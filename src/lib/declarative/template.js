import { TemplateError, valueToString, DEFAULT_HELPERS } from "./helpers.js";
import { parseExpression, evaluateExpression } from "./expression.js";

const MAX_OUTPUT = 20000;
const MAX_EACH = 1000;

function tokenizeTemplate(source) {
  const tokens = [];
  let buf = "";
  let i = 0;
  const n = source.length;

  while (i < n) {
    if (source.startsWith("\\{{", i)) {
      buf += "{{";
      i += 3;
      continue;
    }
    if (source.startsWith("{{", i)) {
      if (buf) {
        tokens.push({ type: "text", value: buf });
        buf = "";
      }
      let j = i + 2;
      let quote = null;
      let end = -1;
      while (j < n) {
        const c = source[j];
        if (quote) {
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === quote) quote = null;
          j++;
          continue;
        }
        if (c === '"' || c === "'" || c === "`") {
          quote = c;
          j++;
          continue;
        }
        if (c === "}" && source[j + 1] === "}") {
          end = j;
          break;
        }
        j++;
      }
      if (end === -1) throw new TemplateError("Не закрыт тег {{ ... }}");
      tokens.push(classifyTag(source.slice(i + 2, end)));
      i = end + 2;
      continue;
    }
    buf += source[i];
    i++;
  }
  if (buf) tokens.push({ type: "text", value: buf });
  return tokens;
}

function classifyTag(inner) {
  const raw = inner.trim();
  if (!raw) throw new TemplateError("Пустой тег {{ }}");
  if (inner.startsWith("!")) return { type: "tag", kind: "comment", block: true };

  if (raw.startsWith("#")) {
    const match = /^#([A-Za-z]+)\s*([\s\S]*)$/.exec(raw);
    if (!match) throw new TemplateError(`Некорректный тег {{${raw}}}`);
    const name = match[1];
    const rest = match[2].trim();
    if (name !== "if" && name !== "each") {
      throw new TemplateError(`Неизвестный блок {{#${name}}}. Доступны: if, each`);
    }
    if (!rest) throw new TemplateError(`У тега {{#${name}}} нет выражения`);
    return { type: "tag", kind: "open", name, expr: parseExpression(rest), block: true };
  }

  if (raw === "else") return { type: "tag", kind: "else", block: true };
  if (/^else\b/.test(raw)) {
    throw new TemplateError("Используйте {{else}} и вложенный {{#if}}");
  }

  if (raw.startsWith("/")) {
    const name = raw.slice(1).trim();
    if (name !== "if" && name !== "each") {
      throw new TemplateError(`Неизвестный закрывающий тег {{/${name}}}`);
    }
    return { type: "tag", kind: "close", name, block: true };
  }

  return { type: "tag", kind: "expr", expr: parseExpression(raw), block: false };
}

function trimStandalone(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== "tag" || !token.block) continue;

    const prev = i > 0 && tokens[i - 1].type === "text" ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length && tokens[i + 1].type === "text" ? tokens[i + 1] : null;

    let prevTail = null;
    let prevOk = false;
    if (prev) {
      const value = prev.value;
      const nl = value.lastIndexOf("\n");
      const tail = nl >= 0 ? value.slice(nl + 1) : value;
      const atStart = i - 1 === 0;
      if (/^[ \t]*$/.test(tail) && (nl >= 0 || atStart || value.length === 0)) {
        prevOk = true;
        prevTail = tail;
      }
    } else if (i === 0 || tokens[i - 1].type === "tag") {
      prevOk = true;
      prevTail = "";
    }

    let nextCut = null;
    let nextOk = false;
    if (next) {
      const value = next.value;
      const match = /^[ \t]*\r?\n/.exec(value);
      if (match) {
        nextOk = true;
        nextCut = match[0].length;
      } else if (/^[ \t]*$/.test(value) && i + 1 === tokens.length - 1) {
        nextOk = true;
        nextCut = value.length;
      }
    } else if (i === tokens.length - 1) {
      nextOk = true;
      nextCut = 0;
    }

    if (prevOk && nextOk) {
      if (prev && prevTail) prev.value = prev.value.slice(0, prev.value.length - prevTail.length);
      if (next && nextCut) next.value = next.value.slice(nextCut);
    }
  }
}

function parseTemplate(source) {
  const tokens = tokenizeTemplate(source);
  trimStandalone(tokens);

  const root = { type: "root", body: [] };
  const stack = [{ node: root, branch: "body", tag: null }];

  for (const token of tokens) {
    const frame = stack[stack.length - 1];
    const target = frame.node[frame.branch];

    if (token.type === "text") {
      if (token.value) target.push({ type: "text", value: token.value });
      continue;
    }

    if (token.kind === "comment") continue;

    if (token.kind === "expr") {
      target.push({ type: "expr", expr: token.expr });
      continue;
    }

    if (token.kind === "open") {
      const node =
        token.name === "if"
          ? { type: "if", test: token.expr, consequent: [], alternate: null }
          : { type: "each", expr: token.expr, consequent: [] };
      target.push(node);
      stack.push({ node, branch: "consequent", tag: token.name });
    } else if (token.kind === "else") {
      if (frame.tag !== "if" || frame.branch === "alternate") {
        throw new TemplateError("{{else}} может использоваться только один раз внутри {{#if}}");
      }
      frame.node.alternate = [];
      frame.branch = "alternate";
    } else if (token.kind === "close") {
      if (stack.length === 1) {
        throw new TemplateError(`Лишний закрывающий тег {{/${token.name}}}`);
      }
      if (frame.tag !== token.name) {
        throw new TemplateError(
          `Не совпадают теги: ожидался {{/${frame.tag}}}, встретился {{/${token.name}}}`
        );
      }
      stack.pop();
    }
  }

  if (stack.length > 1) {
    const open = stack[stack.length - 1];
    throw new TemplateError(`Не закрыт тег {{#${open.tag}}}`);
  }
  return root;
}

function pushOut(out, state, text) {
  state.length += text.length;
  if (state.length > MAX_OUTPUT) {
    throw new TemplateError(`Слишком длинное сообщение (лимит ${MAX_OUTPUT} символов)`);
  }
  out.push(text);
}

function renderNodes(nodes, scope, helpers, out, state) {
  for (const node of nodes) {
    if (node.type === "text") {
      pushOut(out, state, node.value);
    } else if (node.type === "expr") {
      const value = evaluateExpression(node.expr, scope, helpers);
      pushOut(out, state, valueToString(value));
    } else if (node.type === "if") {
      const ok = Boolean(evaluateExpression(node.test, scope, helpers));
      renderNodes(ok ? node.consequent : node.alternate || [], scope, helpers, out, state);
    } else if (node.type === "each") {
      const list = evaluateExpression(node.expr, scope, helpers);
      if (list === null || list === undefined) continue;
      if (!Array.isArray(list)) throw new TemplateError("Блок {{#each}} ожидает список");
      if (list.length > MAX_EACH) {
        throw new TemplateError(`Слишком много элементов для {{#each}} (лимит ${MAX_EACH})`);
      }
      for (let index = 0; index < list.length; index++) {
        const child = Object.create(scope);
        child["this"] = list[index];
        child["@index"] = index;
        child["@number"] = index + 1;
        child["@first"] = index === 0;
        child["@last"] = index === list.length - 1;
        renderNodes(node.consequent, child, helpers, out, state);
      }
    }
  }
}

export function renderDeclarativeTemplate(source, context = {}, extraHelpers = {}) {
  const ast = parseTemplate(String(source ?? ""));
  const scope = Object.create(null);
  for (const [key, value] of Object.entries(context || {})) scope[key] = value;
  const helpers = { ...DEFAULT_HELPERS, ...extraHelpers };
  const out = [];
  renderNodes(ast.body, scope, helpers, out, { length: 0 });
  return out.join("");
}

export { TemplateError };
