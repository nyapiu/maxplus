import { TemplateError, formatDate, pluralForm } from "./helpers.js";
import { parseExpression } from "./parser.js";

const MAX_OUTPUT = 20000;
const MAX_STEPS = 100000;

const THUNK = Symbol("thunk");

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isThunk(value) {
  return value !== null && typeof value === "object" && value[THUNK] === true;
}

function isAttrs(value) {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value) || isThunk(value)) return false;
  if (typeof value === "function") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function makeThunk(fn, label) {
  return { [THUNK]: true, fn, label, state: 0, value: undefined };
}

function force(value) {
  if (!isThunk(value)) return value;
  if (value.state === 2) return value.value;
  if (value.state === 1) {
    throw new TemplateError(`Циклическая зависимость: «${value.label}» ссылается само на себя`);
  }
  value.state = 1;
  try {
    value.value = value.fn();
  } catch (error) {
    value.state = 0;
    throw error;
  }
  value.state = 2;
  return value.value;
}

function describeValue(value) {
  if (isThunk(value)) return "значение";
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return "строка";
  if (typeof value === "number") return `число ${value}`;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "function") return "функция";
  if (Array.isArray(value)) return "список";
  if (isAttrs(value)) return "набор { … }";
  return typeof value;
}

function typeOf(value) {
  value = force(value);
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "function") return "lambda";
  if (Array.isArray(value)) return "list";
  if (isAttrs(value)) return "set";
  return "unknown";
}

function valueToString(value) {
  value = force(value);
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TemplateError("Число нельзя подставить в текст");
    return String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "function") {
    throw new TemplateError("Функцию нельзя подставить в текст — вызовите её с аргументом");
  }
  if (Array.isArray(value)) return value.map((item) => valueToString(item)).join(" ");
  if (isAttrs(value)) {
    throw new TemplateError("Набор { … } нельзя подставить в текст — выберите поле, например name");
  }
  return String(value);
}

function nixEquals(a, b) {
  a = force(a);
  b = force(b);
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a === "function" || typeof b === "function") {
    throw new TemplateError("Функции нельзя сравнивать через == или !=");
  }
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!nixEquals(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  if (isAttrs(a)) {
    if (!isAttrs(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!hasOwn(b, key)) return false;
      if (!nixEquals(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function expectString(value, where) {
  value = force(value);
  if (typeof value !== "string") {
    throw new TemplateError(`${where}: ожидалась строка, а получено ${describeValue(value)}`);
  }
  return value;
}

function expectList(value, where) {
  value = force(value);
  if (!Array.isArray(value)) {
    throw new TemplateError(`${where}: ожидался список [ … ], а получено ${describeValue(value)}`);
  }
  return value;
}

function expectAttrs(value, where) {
  value = force(value);
  if (!isAttrs(value)) {
    throw new TemplateError(`${where}: ожидался набор { … }, а получено ${describeValue(value)}`);
  }
  return value;
}

function expectNumber(value, where) {
  value = force(value);
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new TemplateError(`${where}: ожидалось число, а получено ${describeValue(value)}`);
  }
  return value;
}

function expectInt(value, where) {
  value = force(value);
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new TemplateError(`${where}: ожидалось целое число, а получено ${describeValue(value)}`);
  }
  return value;
}

function expectBool(value, where) {
  value = force(value);
  if (typeof value !== "boolean") {
    throw new TemplateError(`Ожидалось true или false (${where}), а получено ${describeValue(value)}`);
  }
  return value;
}

function curry(name, arity, impl) {
  const build = (args) => {
    const fn = (arg) => {
      const all = [...args, arg];
      if (all.length < arity) return build(all);
      try {
        return impl(...all);
      } catch (error) {
        if (error instanceof TemplateError) throw error;
        throw new TemplateError(error?.message || `Ошибка в функции ${name}`);
      }
    };
    fn.fnName = name;
    return fn;
  };
  return build([]);
}

function applyValue(fn, arg) {
  fn = force(fn);
  if (typeof fn !== "function") {
    throw new TemplateError(`Нельзя вызвать ${describeValue(fn)} как функцию — слева от аргумента должна быть функция`);
  }
  return force(fn(arg));
}

function lookupEnv(env, name) {
  const withs = [];
  let frame = env;
  while (frame) {
    if (frame.vars && hasOwn(frame.vars, name)) return frame.vars[name];
    if (frame.withValue) withs.push(frame.withValue);
    frame = frame.parent;
  }
  for (const attrs of withs) {
    if (hasOwn(attrs, name)) return attrs[name];
  }
  throw new TemplateError(`Неизвестная переменная «${name}»`);
}

function assignAttr(target, path, value) {
  let obj = target;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (hasOwn(obj, key)) {
      const existing = force(obj[key]);
      if (!isAttrs(existing)) {
        throw new TemplateError(
          `Поле «${path.slice(0, i + 1).join(".")}» уже определено и не является набором { … }`
        );
      }
      obj = existing;
    } else {
      const container = Object.create(null);
      obj[key] = container;
      obj = container;
    }
  }
  const last = path[path.length - 1];
  if (hasOwn(obj, last)) {
    throw new TemplateError(`Поле «${path.join(".")}» уже определено`);
  }
  obj[last] = value;
}

function evalLet(node, env, state) {
  const vars = Object.create(null);
  const frame = { parent: env, vars };
  for (const bind of node.binds) {
    if (bind.kind === "inherit") {
      let from = null;
      if (bind.from) {
        from = expectAttrs(evalNode(bind.from, frame, state), "inherit (…)");
      }
      for (const name of bind.names) {
        if (from) {
          if (!hasOwn(from, name)) {
            throw new TemplateError(`В наборе нет поля «${name}» для inherit`);
          }
          assignAttr(vars, [name], makeThunk(() => force(from[name]), name));
        } else {
          assignAttr(vars, [name], lookupEnv(env, name));
        }
      }
      continue;
    }
    const thunk = makeThunk(() => evalNode(bind.value, frame, state), bind.path.join("."));
    assignAttr(vars, bind.path, thunk);
  }
  return evalNode(node.body, frame, state);
}

function evalAttrs(node, env, state) {
  const obj = Object.create(null);
  const targetEnv = node.rec ? { parent: env, vars: obj } : env;
  for (const bind of node.binds) {
    if (bind.kind === "inherit") {
      let from = null;
      if (bind.from) {
        from = expectAttrs(evalNode(bind.from, targetEnv, state), "inherit (…)");
      }
      for (const name of bind.names) {
        let value;
        if (from) {
          if (!hasOwn(from, name)) {
            throw new TemplateError(`В наборе нет поля «${name}» для inherit`);
          }
          value = force(from[name]);
        } else {
          value = lookupEnv(env, name);
        }
        assignAttr(obj, [name], node.rec ? makeThunk(() => force(value), name) : value);
      }
      continue;
    }
    if (node.rec) {
      const thunk = makeThunk(() => evalNode(bind.value, targetEnv, state), bind.path.join("."));
      assignAttr(obj, bind.path, thunk);
    } else {
      assignAttr(obj, bind.path, evalNode(bind.value, env, state));
    }
  }
  return obj;
}

function makeClosure(param, body, env, state) {
  const fn = (arg) => {
    const frame = { parent: env, vars: Object.create(null) };
    frame.vars[param] = arg;
    return evalNode(body, frame, state);
  };
  fn.fnName = "лямбда";
  return fn;
}

function evalBinary(node, env, state) {
  const op = node.op;
  if (op === "&&") {
    const left = expectBool(evalNode(node.left, env, state), "&&");
    return left ? expectBool(evalNode(node.right, env, state), "&&") : false;
  }
  if (op === "||") {
    const left = expectBool(evalNode(node.left, env, state), "||");
    return left ? true : expectBool(evalNode(node.right, env, state), "||");
  }
  if (op === "->") {
    const left = expectBool(evalNode(node.left, env, state), "->");
    return left ? expectBool(evalNode(node.right, env, state), "->") : true;
  }
  const left = force(evalNode(node.left, env, state));
  const right = force(evalNode(node.right, env, state));
  switch (op) {
    case "+":
      if (typeof left === "number" && typeof right === "number") return left + right;
      if (typeof left === "string" && typeof right === "string") return left + right;
      throw new TemplateError(
        `Оператор + работает с двумя числами или двумя строками, а получено ${describeValue(left)} и ${describeValue(right)}`
      );
    case "-":
      return expectNumber(left, "-") - expectNumber(right, "-");
    case "*":
      return expectNumber(left, "*") * expectNumber(right, "*");
    case "/": {
      const a = expectNumber(left, "/");
      const b = expectNumber(right, "/");
      if (b === 0) throw new TemplateError("Деление на ноль");
      return a / b;
    }
    case "++":
      if (Array.isArray(left) && Array.isArray(right)) return [...left, ...right];
      throw new TemplateError(
        `Оператор ++ соединяет два списка, а получено ${describeValue(left)} и ${describeValue(right)}`
      );
    case "//": {
      if (isAttrs(left) && isAttrs(right)) {
        const out = Object.create(null);
        for (const key of Object.keys(left)) out[key] = left[key];
        for (const key of Object.keys(right)) out[key] = right[key];
        return out;
      }
      throw new TemplateError(
        `Оператор // обновляет один набор { … } другим, а получено ${describeValue(left)} и ${describeValue(right)}`
      );
    }
    case "==":
      return nixEquals(left, right);
    case "!=":
      return !nixEquals(left, right);
    case "<":
    case "<=":
    case ">":
    case ">=": {
      const comparable =
        (typeof left === "number" && typeof right === "number") ||
        (typeof left === "string" && typeof right === "string");
      if (!comparable) {
        throw new TemplateError(
          `Оператор ${op} сравнивает два числа или две строки, а получено ${describeValue(left)} и ${describeValue(right)}`
        );
      }
      if (op === "<") return left < right;
      if (op === "<=") return left <= right;
      if (op === ">") return left > right;
      return left >= right;
    }
    default:
      throw new TemplateError(`Неизвестный оператор «${op}»`);
  }
}

function evalNode(node, env, state) {
  state.steps++;
  if (state.steps > MAX_STEPS) {
    throw new TemplateError("Слишком сложное выражение — превышен лимит вычислений");
  }
  switch (node.type) {
    case "num":
    case "bool":
      return node.value;
    case "null":
      return null;
    case "str": {
      let out = "";
      for (const part of node.parts) {
        if (part.type === "text") out += part.value;
        else out += valueToString(evalNode(part.expr, env, state));
      }
      if (out.length > MAX_OUTPUT) {
        throw new TemplateError(`Слишком длинная строка (лимит ${MAX_OUTPUT} символов)`);
      }
      return out;
    }
    case "var":
      return force(lookupEnv(env, node.name));
    case "lambda":
      return makeClosure(node.param, node.body, env, state);
    case "let":
      return evalLet(node, env, state);
    case "with": {
      const attrs = expectAttrs(evalNode(node.expr, env, state), "with");
      return evalNode(node.body, { parent: env, withValue: attrs }, state);
    }
    case "if": {
      const cond = expectBool(evalNode(node.cond, env, state), "if");
      return evalNode(cond ? node.consequent : node.alternate, env, state);
    }
    case "assert": {
      const cond = expectBool(evalNode(node.cond, env, state), "assert");
      if (!cond) throw new TemplateError("Условие assert не выполнено");
      return evalNode(node.body, env, state);
    }
    case "apply": {
      const fn = force(evalNode(node.fn, env, state));
      const arg = evalNode(node.arg, env, state);
      return applyValue(fn, arg);
    }
    case "select": {
      const target = force(evalNode(node.expr, env, state));
      if (isAttrs(target)) {
        if (hasOwn(target, node.attr)) return force(target[node.attr]);
        if (node.fallback) return evalNode(node.fallback, env, state);
        throw new TemplateError(`В наборе нет поля «${node.attr}»`);
      }
      if (node.fallback) return evalNode(node.fallback, env, state);
      throw new TemplateError(
        `Поле «${node.attr}» можно прочитать только у набора { … }, а получено ${describeValue(target)}`
      );
    }
    case "hasAttr": {
      const target = force(evalNode(node.expr, env, state));
      return isAttrs(target) && hasOwn(target, node.attr);
    }
    case "list":
      return node.items.map((item) => evalNode(item, env, state));
    case "attrs":
      return evalAttrs(node, env, state);
    case "unary": {
      const value = force(evalNode(node.arg, env, state));
      if (node.op === "-") {
        if (typeof value !== "number") {
          throw new TemplateError(`Оператор - работает только с числами, а получено ${describeValue(value)}`);
        }
        return -value;
      }
      return !expectBool(value, "!");
    }
    case "binary":
      return evalBinary(node, env, state);
    default:
      throw new TemplateError("Неподдерживаемое выражение шаблона");
  }
}

function createBuiltins() {
  const now = new Date();
  const builtins = Object.create(null);
  const add = (name, arity, impl) => {
    builtins[name] = curry(name, arity, impl);
  };

  add("toUpper", 1, (s) => expectString(s, "toUpper").toUpperCase());
  add("toLower", 1, (s) => expectString(s, "toLower").toLowerCase());
  add("trim", 1, (s) => expectString(s, "trim").trim());
  add("stringLength", 1, (s) => expectString(s, "stringLength").length);
  add("length", 1, (x) => {
    x = force(x);
    if (Array.isArray(x)) return x.length;
    if (typeof x === "string") return x.length;
    if (isAttrs(x)) return Object.keys(x).length;
    throw new TemplateError(`length: ожидался список, строка или набор, а получено ${describeValue(x)}`);
  });
  add("repeat", 2, (s, n) => {
    const str = expectString(s, "repeat");
    const count = expectInt(n, "repeat");
    if (count < 0) throw new TemplateError("repeat: число повторов не может быть отрицательным");
    if (str.length * count > MAX_OUTPUT) {
      throw new TemplateError(`repeat: строка получится длиннее ${MAX_OUTPUT} символов`);
    }
    return str.repeat(count);
  });
  add("concatStringsSep", 2, (sep, list) => {
    const separator = expectString(sep, "concatStringsSep");
    return expectList(list, "concatStringsSep")
      .map((item) => valueToString(item))
      .join(separator);
  });
  add("toString", 1, (x) => valueToString(x));
  add("date", 1, (fmt) => {
    const format = fmt === null || fmt === undefined || fmt === "" ? "DD.MM.YYYY" : expectString(fmt, "date");
    return formatDate(format, now);
  });
  add("time", 1, (fmt) => {
    const format = fmt === null || fmt === undefined || fmt === "" ? "HH:mm" : expectString(fmt, "time");
    return formatDate(format, now);
  });
  add("pick", 1, (list) => {
    const items = expectList(list, "pick");
    if (!items.length) throw new TemplateError("pick: список пуст");
    return items[Math.floor(Math.random() * items.length)];
  });
  add("random", 2, (a, b) => {
    const low = expectInt(a, "random");
    const high = expectInt(b, "random");
    const min = Math.min(low, high);
    const max = Math.max(low, high);
    return min + Math.floor(Math.random() * (max - min + 1));
  });
  add("plural", 4, (n, one, few, many) =>
    pluralForm(
      expectInt(n, "plural"),
      expectString(one, "plural"),
      expectString(few, "plural"),
      expectString(many, "plural")
    )
  );
  add("map", 2, (fn, list) => {
    if (typeof force(fn) !== "function") {
      throw new TemplateError(`map: ожидалась функция, а получено ${describeValue(fn)}`);
    }
    return expectList(list, "map").map((item) => applyValue(fn, item));
  });
  add("filter", 2, (fn, list) => {
    if (typeof force(fn) !== "function") {
      throw new TemplateError(`filter: ожидалась функция, а получено ${describeValue(fn)}`);
    }
    return expectList(list, "filter").filter((item) => expectBool(applyValue(fn, item), "filter"));
  });
  add("elem", 2, (x, list) => expectList(list, "elem").some((item) => nixEquals(x, item)));
  add("elemAt", 2, (list, i) => {
    const items = expectList(list, "elemAt");
    const index = expectInt(i, "elemAt");
    if (index < 0 || index >= items.length) {
      throw new TemplateError(`elemAt: индекс ${index} вне списка из ${items.length} элементов`);
    }
    return items[index];
  });
  add("head", 1, (list) => {
    const items = expectList(list, "head");
    if (!items.length) throw new TemplateError("head: список пуст");
    return items[0];
  });
  add("tail", 1, (list) => {
    const items = expectList(list, "tail");
    if (!items.length) throw new TemplateError("tail: список пуст");
    return items.slice(1);
  });
  add("range", 2, (a, b) => {
    const first = expectInt(a, "range");
    const last = expectInt(b, "range");
    if (last < first) return [];
    if (last - first > 1000) throw new TemplateError("range: слишком большой диапазон (лимит 1000)");
    const out = [];
    for (let i = first; i <= last; i++) out.push(i);
    return out;
  });
  add("attrNames", 1, (x) => Object.keys(expectAttrs(x, "attrNames")).sort());
  add("attrValues", 1, (x) => {
    const obj = expectAttrs(x, "attrValues");
    return Object.keys(obj)
      .sort()
      .map((key) => force(obj[key]));
  });
  add("typeOf", 1, (x) => typeOf(x));

  return builtins;
}

function createBaseEnv(context, extraHelpers) {
  const vars = Object.create(null);
  const builtins = createBuiltins();

  for (const [name, fn] of Object.entries(builtins)) vars[name] = fn;
  vars.builtins = builtins;

  if (context && typeof context === "object") {
    for (const [key, value] of Object.entries(context)) {
      vars[key] = typeof value === "function" ? wrapHelper(key, value) : value;
    }
  }
  if (extraHelpers && typeof extraHelpers === "object") {
    for (const [key, value] of Object.entries(extraHelpers)) {
      const wrapped = typeof value === "function" ? wrapHelper(key, value) : value;
      vars[key] = wrapped;
      builtins[key] = wrapped;
    }
  }
  return { parent: null, vars };
}

function wrapHelper(name, fn) {
  const wrapper = (arg) => fn(arg);
  wrapper.fnName = name;
  return wrapper;
}

export function renderDeclarativeTemplate(source, context = {}, extraHelpers = {}) {
  const text = String(source ?? "");
  if (!text.trim()) return "";
  const ast = parseExpression(text);
  const env = createBaseEnv(context, extraHelpers);
  const state = { steps: 0 };
  let value;
  try {
    value = evalNode(ast, env, state);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new TemplateError("Слишком глубокая рекурсия в шаблоне");
    }
    throw error;
  }
  const out = valueToString(value);
  if (out.length > MAX_OUTPUT) {
    throw new TemplateError(`Слишком длинное сообщение (лимит ${MAX_OUTPUT} символов)`);
  }
  return out;
}

export { TemplateError };
