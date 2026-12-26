import { TemplateError } from "./helpers.js";

const BLOCKED_ARGS = new Set([
  "let",
  "in",
  "with",
  "if",
  "then",
  "else",
  "assert",
  "inherit",
  "rec",
  "or",
]);

const BINARY = {
  "->": { prec: 1, right: true },
  "||": { prec: 2, right: false },
  "&&": { prec: 3, right: false },
  "==": { prec: 4, right: false },
  "!=": { prec: 4, right: false },
  "<": { prec: 5, right: false },
  "<=": { prec: 5, right: false },
  ">": { prec: 5, right: false },
  ">=": { prec: 5, right: false },
  "//": { prec: 6, right: true },
  "+": { prec: 7, right: false },
  "-": { prec: 7, right: false },
  "*": { prec: 8, right: false },
  "/": { prec: 8, right: false },
  "++": { prec: 9, right: true },
};

function skipDoubleQuoted(source, start) {
  let i = start + 1;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    if (ch === "$" && source[i + 1] === "{") {
      i = findInterpEnd(source, i + 2) + 1;
      continue;
    }
    i++;
  }
  throw new TemplateError('Не закрыта строка "…"');
}

function skipIndentedString(source, start) {
  let i = start + 2;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (ch === "'" && source[i + 1] === "'") {
      const nx = source[i + 2];
      if (nx === "'" || nx === "$") {
        i += 3;
        continue;
      }
      if (nx === "\\") {
        i += 4;
        continue;
      }
      return i + 2;
    }
    if (ch === "$" && source[i + 1] === "{") {
      i = findInterpEnd(source, i + 2) + 1;
      continue;
    }
    i++;
  }
  throw new TemplateError("Не закрыта строка ''…''");
}

function findInterpEnd(source, start) {
  let i = start;
  const n = source.length;
  let depth = 1;
  while (i < n) {
    const ch = source[i];
    if (ch === '"') {
      i = skipDoubleQuoted(source, i);
      continue;
    }
    if (ch === "'" && source[i + 1] === "'") {
      i = skipIndentedString(source, i);
      continue;
    }
    if (ch === "#") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  throw new TemplateError("Не закрыта интерполяция ${…}");
}

function readDoubleString(source, start) {
  let i = start + 1;
  const n = source.length;
  const parts = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      parts.push({ type: "text", value: buf });
      buf = "";
    }
  };
  while (i < n) {
    const ch = source[i];
    if (ch === '"') {
      flush();
      return { parts, next: i + 1 };
    }
    if (ch === "\\") {
      const e = source[i + 1];
      if (e === undefined) break;
      if (e === "n") buf += "\n";
      else if (e === "t") buf += "\t";
      else if (e === "r") buf += "\r";
      else buf += e;
      i += 2;
      continue;
    }
    if (ch === "$" && source[i + 1] === "{") {
      flush();
      const end = findInterpEnd(source, i + 2);
      parts.push({ type: "interp", source: source.slice(i + 2, end) });
      i = end + 1;
      continue;
    }
    buf += ch;
    i++;
  }
  throw new TemplateError('Не закрыта строка "…"');
}

function dedentParts(parts) {
  const list = parts.map((part) => ({ ...part }));
  if (list.length && list[0].type === "text" && list[0].value.startsWith("\n")) {
    list[0].value = list[0].value.slice(1);
    if (!list[0].value) list.shift();
  }
  const probe = list.map((part) => (part.type === "text" ? part.value : "\u0001")).join("");
  let minIndent = Infinity;
  for (const line of probe.split("\n")) {
    const trimmed = line.replace(/^[ \t]*/, "");
    if (!trimmed.length) continue;
    const indent = line.length - trimmed.length;
    if (indent < minIndent) minIndent = indent;
  }
  if (minIndent === Infinity) minIndent = 0;
  if (minIndent <= 0) return list;

  let atLineStart = true;
  let stripped = 0;
  const out = [];
  for (const part of list) {
    if (part.type !== "text") {
      out.push(part);
      atLineStart = false;
      stripped = 0;
      continue;
    }
    let value = "";
    for (const ch of part.value) {
      if (atLineStart && ch === " " && stripped < minIndent) {
        stripped++;
        continue;
      }
      if (ch === "\n") {
        value += ch;
        atLineStart = true;
        stripped = 0;
        continue;
      }
      atLineStart = false;
      stripped = 0;
      value += ch;
    }
    if (value) out.push({ ...part, value });
  }
  return out;
}

function readIndentedString(source, start) {
  let i = start + 2;
  const n = source.length;
  const parts = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      parts.push({ type: "text", value: buf });
      buf = "";
    }
  };
  while (i < n) {
    const ch = source[i];
    if (ch === "'" && source[i + 1] === "'") {
      const nx = source[i + 2];
      if (nx === "'") {
        buf += "''";
        i += 3;
        continue;
      }
      if (nx === "$") {
        buf += "$";
        i += 3;
        continue;
      }
      if (nx === "\\") {
        const e = source[i + 3];
        if (e === "n") buf += "\n";
        else if (e === "t") buf += "\t";
        else if (e === "r") buf += "\r";
        else buf += e ?? "";
        i += 4;
        continue;
      }
      flush();
      return { parts: dedentParts(parts), next: i + 2 };
    }
    if (ch === "$" && source[i + 1] === "{") {
      flush();
      const end = findInterpEnd(source, i + 2);
      parts.push({ type: "interp", source: source.slice(i + 2, end) });
      i = end + 1;
      continue;
    }
    buf += ch;
    i++;
  }
  throw new TemplateError("Не закрыта строка ''…''");
}

export function tokenize(source) {
  const tokens = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "#") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === '"') {
      const res = readDoubleString(source, i);
      tokens.push({ type: "str", parts: res.parts });
      i = res.next;
      continue;
    }
    if (ch === "'" && source[i + 1] === "'") {
      const res = readIndentedString(source, i);
      tokens.push({ type: "str", parts: res.parts });
      i = res.next;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = /^[0-9]+(?:\.[0-9]+)?/.exec(source.slice(i));
      tokens.push({ type: "num", value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
      tokens.push({ type: "ident", value: m[0] });
      i += m[0].length;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (["++", "//", "==", "!=", "<=", ">=", "&&", "||", "->"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/!<>=;:,.[](){}?".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    throw new TemplateError(`Неожиданный символ «${ch}»`);
  }
  tokens.push({ type: "eof" });
  return tokens;
}

class Parser {
  constructor(tokens, source) {
    this.tokens = tokens;
    this.pos = 0;
    this.source = source;
  }

  peek(offset = 0) {
    return this.tokens[this.pos + offset] || { type: "eof" };
  }

  next() {
    const t = this.peek();
    if (t.type !== "eof") this.pos++;
    return t;
  }

  isOp(value, offset = 0) {
    const t = this.peek(offset);
    return t.type === "op" && t.value === value;
  }

  isIdent(value, offset = 0) {
    const t = this.peek(offset);
    return t.type === "ident" && t.value === value;
  }

  matchOp(value) {
    if (this.isOp(value)) {
      this.pos++;
      return true;
    }
    return false;
  }

  matchIdent(value) {
    if (this.isIdent(value)) {
      this.pos++;
      return true;
    }
    return false;
  }

  expectOp(value) {
    if (!this.matchOp(value)) {
      const t = this.peek();
      throw new TemplateError(`Ожидалось «${value}», а получено «${t.value ?? "конец"}»`);
    }
  }

  expectIdent(value) {
    if (!this.matchIdent(value)) {
      const t = this.peek();
      throw new TemplateError(`Ожидалось слово «${value}», а получено «${t.value ?? "конец"}»`);
    }
  }

  parseExpression() {
    const t = this.peek();
    if (t.type === "ident" && this.isOp(":", 1)) {
      this.next();
      this.next();
      const body = this.parseExpression();
      return { type: "lambda", param: t.value, body };
    }
    if (t.type === "ident" && t.value === "let") return this.parseLet();
    if (t.type === "ident" && t.value === "with") return this.parseWith();
    if (t.type === "ident" && t.value === "if") return this.parseIf();
    if (t.type === "ident" && t.value === "assert") return this.parseAssert();
    return this.parseBinary(1);
  }

  parseLet() {
    this.next();
    const binds = [];
    while (!this.isIdent("in")) {
      if (this.peek().type === "eof") throw new TemplateError("В let не хватает in");
      binds.push(this.parseBinding());
    }
    this.next();
    const body = this.parseExpression();
    return { type: "let", binds, body };
  }

  parseWith() {
    this.next();
    const expr = this.parseExpression();
    this.expectOp(";");
    const body = this.parseExpression();
    return { type: "with", expr, body };
  }

  parseIf() {
    this.next();
    const cond = this.parseExpression();
    this.expectIdent("then");
    const consequent = this.parseExpression();
    this.expectIdent("else");
    const alternate = this.parseExpression();
    return { type: "if", cond, consequent, alternate };
  }

  parseAssert() {
    this.next();
    const cond = this.parseExpression();
    this.expectOp(";");
    const body = this.parseExpression();
    return { type: "assert", cond, body };
  }

  parseBinding() {
    if (this.matchIdent("inherit")) {
      let from = null;
      if (this.matchOp("(")) {
        from = this.parseExpression();
        this.expectOp(")");
      }
      const names = [];
      while (this.peek().type === "ident") names.push(this.next().value);
      this.expectOp(";");
      return { kind: "inherit", from, names };
    }
    const path = [this.parseAttrName()];
    while (this.matchOp(".")) path.push(this.parseAttrName());
    this.expectOp("=");
    const value = this.parseExpression();
    this.expectOp(";");
    return { kind: "attr", path, value };
  }

  parseAttrName() {
    const t = this.peek();
    if (t.type === "ident") {
      this.next();
      return t.value;
    }
    if (t.type === "str") {
      this.next();
      if (!t.parts.every((part) => part.type === "text")) {
        throw new TemplateError("Динамические имена полей пока не поддерживаются");
      }
      return t.parts.map((part) => part.value).join("");
    }
    throw new TemplateError(`Ожидалось имя поля, а получено «${t.value ?? t.type}»`);
  }

  parseAttrSet(rec) {
    const binds = [];
    while (!this.isOp("}")) {
      if (this.peek().type === "eof") throw new TemplateError("Не закрыт набор { … }");
      binds.push(this.parseBinding());
    }
    this.next();
    return { type: "attrs", rec, binds };
  }

  parseList() {
    const items = [];
    while (!this.isOp("]")) {
      if (this.peek().type === "eof") throw new TemplateError("Не закрыт список [ … ]");
      items.push(this.parseSelect());
    }
    this.next();
    return { type: "list", items };
  }

  parseBinary(minPrec) {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.type !== "op" || !(t.value in BINARY)) break;
      const info = BINARY[t.value];
      if (info.prec < minPrec) break;
      this.next();
      const right = this.parseBinary(info.right ? info.prec : info.prec + 1);
      left = { type: "binary", op: t.value, left, right };
    }
    return left;
  }

  parseUnary() {
    if (this.matchOp("-")) return { type: "unary", op: "-", arg: this.parseUnary() };
    if (this.matchOp("!")) return { type: "unary", op: "!", arg: this.parseUnary() };
    return this.parseApply();
  }

  parseApply() {
    let fn = this.parseSelect();
    for (;;) {
      const t = this.peek();
      const canStart =
        t.type === "num" ||
        t.type === "str" ||
        (t.type === "op" && (t.value === "(" || t.value === "[" || t.value === "{")) ||
        (t.type === "ident" && !BLOCKED_ARGS.has(t.value));
      if (!canStart) break;
      const arg = this.parseSelect();
      fn = { type: "apply", fn, arg };
    }
    return fn;
  }

  parseSelect() {
    let expr = this.parseAtom();
    for (;;) {
      if (this.matchOp(".")) {
        const attr = this.next();
        if (attr.type !== "ident") {
          throw new TemplateError(`После точки ожидалось имя поля, а получено «${attr.value ?? attr.type}»`);
        }
        let fallback = null;
        if (this.isIdent("or")) {
          this.next();
          fallback = this.parseSelect();
        }
        expr = { type: "select", expr, attr: attr.value, fallback };
      } else if (this.matchOp("?")) {
        const attr = this.next();
        if (attr.type !== "ident") throw new TemplateError("После ? ожидалось имя поля");
        expr = { type: "hasAttr", expr, attr: attr.value };
      } else break;
    }
    return expr;
  }

  parseAtom() {
    const t = this.next();
    if (t.type === "eof") throw new TemplateError("Неожиданный конец выражения");
    if (t.type === "num") return { type: "num", value: t.value };
    if (t.type === "str") return { type: "str", parts: this.buildString(t) };
    if (t.type === "ident") {
      if (t.value === "true") return { type: "bool", value: true };
      if (t.value === "false") return { type: "bool", value: false };
      if (t.value === "null") return { type: "null" };
      if (t.value === "rec" && this.isOp("{")) {
        this.next();
        return this.parseAttrSet(true);
      }
      return { type: "var", name: t.value };
    }
    if (t.type === "op") {
      if (t.value === "(") {
        const expr = this.parseExpression();
        this.expectOp(")");
        return expr;
      }
      if (t.value === "[") return this.parseList();
      if (t.value === "{") return this.parseAttrSet(false);
    }
    throw new TemplateError(`Неожиданный элемент выражения: «${t.value ?? t.type}»`);
  }

  buildString(token) {
    return token.parts.map((part) => {
      if (part.type === "text") return { type: "text", value: part.value };
      return { type: "expr", expr: parseExpression(part.source) };
    });
  }
}

export function parseExpression(source) {
  const tokens = tokenize(source);
  const parser = new Parser(tokens, source);
  const ast = parser.parseExpression();
  if (parser.peek().type !== "eof") {
    throw new TemplateError(`Лишний текст в выражении: «${parser.peek().value}»`);
  }
  return ast;
}
