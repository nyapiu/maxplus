import { TemplateError, valueToString } from "./helpers.js";

function tokenizeExpr(src) {
  const tokens = [];
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      let value = "";
      let closed = false;
      while (j < n) {
        const c = src[j];
        if (c === "\\") {
          const next = src[j + 1];
          if (next === undefined) break;
          if (next === "n") value += "\n";
          else if (next === "t") value += "\t";
          else if (next === "r") value += "\r";
          else value += next;
          j += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          j++;
          break;
        }
        value += c;
        j++;
      }
      if (!closed) throw new TemplateError(`Не закрыта строка в выражении: ${src.trim()}`);
      tokens.push({ type: "str", value });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const match = /^[0-9]+(?:\.[0-9]+)?/.exec(src.slice(i));
      tokens.push({ type: "num", value: Number(match[0]) });
      i += match[0].length;
      continue;
    }

    if (/[A-Za-z_$@]/.test(ch)) {
      const match = /^[A-Za-z0-9_$@]+/.exec(src.slice(i));
      tokens.push({ type: "ident", value: match[0] });
      i += match[0].length;
      continue;
    }

    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ type: "op", value: three === "===" ? "==" : "!=" });
      i += 3;
      continue;
    }

    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }

    if ("+-*/%!<>?:()[],.".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    throw new TemplateError(`Неожиданный символ «${ch}» в выражении`);
  }

  return tokens;
}

class ExprParser {
  constructor(tokens, source) {
    this.tokens = tokens;
    this.pos = 0;
    this.source = source;
  }

  peek() {
    return this.tokens[this.pos];
  }

  next() {
    return this.tokens[this.pos++];
  }

  isOp(value) {
    const token = this.peek();
    return Boolean(token && token.type === "op" && token.value === value);
  }

  matchOp(value) {
    if (this.isOp(value)) {
      this.pos++;
      return true;
    }
    return false;
  }

  expectOp(value) {
    if (!this.matchOp(value)) {
      throw new TemplateError(`Ожидалось «${value}» в выражении: ${this.source.trim()}`);
    }
  }

  parse() {
    const node = this.parseTernary();
    if (this.pos < this.tokens.length) {
      throw new TemplateError(`Лишний фрагмент в выражении: ${this.source.trim()}`);
    }
    return node;
  }

  parseTernary() {
    const test = this.parseOr();
    if (this.matchOp("?")) {
      const consequent = this.parseTernary();
      this.expectOp(":");
      const alternate = this.parseTernary();
      return { type: "cond", test, consequent, alternate };
    }
    return test;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.matchOp("||")) {
      left = { type: "binary", op: "||", left, right: this.parseAnd() };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseEquality();
    while (this.matchOp("&&")) {
      left = { type: "binary", op: "&&", left, right: this.parseEquality() };
    }
    return left;
  }

  parseEquality() {
    let left = this.parseComparison();
    for (;;) {
      if (this.matchOp("==")) left = { type: "binary", op: "==", left, right: this.parseComparison() };
      else if (this.matchOp("!=")) left = { type: "binary", op: "!=", left, right: this.parseComparison() };
      else break;
    }
    return left;
  }

  parseComparison() {
    let left = this.parseAdditive();
    for (;;) {
      if (this.matchOp("<=")) left = { type: "binary", op: "<=", left, right: this.parseAdditive() };
      else if (this.matchOp(">=")) left = { type: "binary", op: ">=", left, right: this.parseAdditive() };
      else if (this.matchOp("<")) left = { type: "binary", op: "<", left, right: this.parseAdditive() };
      else if (this.matchOp(">")) left = { type: "binary", op: ">", left, right: this.parseAdditive() };
      else break;
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.matchOp("+")) left = { type: "binary", op: "+", left, right: this.parseMultiplicative() };
      else if (this.matchOp("-")) left = { type: "binary", op: "-", left, right: this.parseMultiplicative() };
      else break;
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      if (this.matchOp("*")) left = { type: "binary", op: "*", left, right: this.parseUnary() };
      else if (this.matchOp("/")) left = { type: "binary", op: "/", left, right: this.parseUnary() };
      else if (this.matchOp("%")) left = { type: "binary", op: "%", left, right: this.parseUnary() };
      else break;
    }
    return left;
  }

  parseUnary() {
    if (this.matchOp("!")) return { type: "unary", op: "!", arg: this.parseUnary() };
    if (this.matchOp("-")) return { type: "unary", op: "-", arg: this.parseUnary() };
    if (this.matchOp("+")) return { type: "unary", op: "+", arg: this.parseUnary() };
    return this.parsePostfix();
  }

  parsePostfix() {
    let node = this.parsePrimary();
    for (;;) {
      if (this.matchOp(".")) {
        const id = this.next();
        if (!id || id.type !== "ident") {
          throw new TemplateError("После точки ожидалось имя свойства");
        }
        node = { type: "member", object: node, property: id.value };
      } else if (this.matchOp("[")) {
        const index = this.parseTernary();
        this.expectOp("]");
        node = { type: "index", object: node, index };
      } else if (this.isOp("(")) {
        if (node.type !== "var") {
          throw new TemplateError("Вызывать можно только встроенные функции");
        }
        this.next();
        const args = [];
        if (!this.isOp(")")) {
          args.push(this.parseTernary());
          while (this.matchOp(",")) {
            args.push(this.parseTernary());
          }
        }
        this.expectOp(")");
        node = { type: "call", name: node.name, args };
      } else {
        break;
      }
    }
    return node;
  }

  parsePrimary() {
    const token = this.next();
    if (!token) {
      throw new TemplateError(`Неожиданный конец выражения: ${this.source.trim()}`);
    }
    if (token.type === "num") return { type: "num", value: token.value };
    if (token.type === "str") return { type: "str", value: token.value };
    if (token.type === "ident") {
      if (token.value === "true") return { type: "bool", value: true };
      if (token.value === "false") return { type: "bool", value: false };
      if (token.value === "null") return { type: "null" };
      return { type: "var", name: token.value };
    }
    if (token.type === "op" && token.value === "(") {
      const node = this.parseTernary();
      this.expectOp(")");
      return node;
    }
    if (token.type === "op" && token.value === "[") {
      const items = [];
      if (!this.isOp("]")) {
        items.push(this.parseTernary());
        while (this.matchOp(",")) {
          if (this.isOp("]")) break;
          items.push(this.parseTernary());
        }
      }
      this.expectOp("]");
      return { type: "array", items };
    }
    throw new TemplateError(`Неожиданный элемент выражения: «${token.value}»`);
  }
}

export function parseExpression(source) {
  const tokens = tokenizeExpr(source);
  if (!tokens.length) throw new TemplateError("Пустое выражение");
  return new ExprParser(tokens, source).parse();
}

function equals(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === "object" || typeof b === "object") return false;
  return String(a) === String(b);
}

function applyBinary(op, left, right) {
  switch (op) {
    case "+":
      if (typeof left === "string" || typeof right === "string") {
        return valueToString(left) + valueToString(right);
      }
      return Number(left) + Number(right);
    case "-":
      return Number(left) - Number(right);
    case "*":
      return Number(left) * Number(right);
    case "/":
      return Number(left) / Number(right);
    case "%":
      return Number(left) % Number(right);
    case "==":
      return equals(left, right);
    case "!=":
      return !equals(left, right);
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
    default:
      throw new TemplateError(`Неизвестный оператор «${op}»`);
  }
}

export function evaluateExpression(node, scope, helpers) {
  switch (node.type) {
    case "num":
    case "str":
    case "bool":
      return node.value;
    case "null":
      return null;
    case "array":
      return node.items.map((item) => evaluateExpression(item, scope, helpers));
    case "var": {
      if (node.name in scope) return scope[node.name];
      throw new TemplateError(`Неизвестная переменная «${node.name}»`);
    }
    case "member": {
      const object = evaluateExpression(node.object, scope, helpers);
      if (object === null || object === undefined) {
        throw new TemplateError(`Не удалось прочитать свойство «${node.property}»`);
      }
      return object[node.property];
    }
    case "index": {
      const object = evaluateExpression(node.object, scope, helpers);
      if (object === null || object === undefined) {
        throw new TemplateError("Не удалось прочитать элемент по индексу");
      }
      return object[evaluateExpression(node.index, scope, helpers)];
    }
    case "unary": {
      const value = evaluateExpression(node.arg, scope, helpers);
      if (node.op === "!") return !value;
      if (node.op === "-") return -Number(value);
      return Number(value);
    }
    case "cond": {
      const test = evaluateExpression(node.test, scope, helpers);
      return test
        ? evaluateExpression(node.consequent, scope, helpers)
        : evaluateExpression(node.alternate, scope, helpers);
    }
    case "binary": {
      if (node.op === "&&") {
        const left = evaluateExpression(node.left, scope, helpers);
        return left ? evaluateExpression(node.right, scope, helpers) : left;
      }
      if (node.op === "||") {
        const left = evaluateExpression(node.left, scope, helpers);
        return left ? left : evaluateExpression(node.right, scope, helpers);
      }
      const left = evaluateExpression(node.left, scope, helpers);
      const right = evaluateExpression(node.right, scope, helpers);
      return applyBinary(node.op, left, right);
    }
    case "call": {
      const fn = helpers[node.name];
      if (typeof fn !== "function") throw new TemplateError(`Неизвестная функция «${node.name}»`);
      const args = node.args.map((arg) => evaluateExpression(arg, scope, helpers));
      try {
        return fn(...args);
      } catch (error) {
        if (error instanceof TemplateError) throw error;
        throw new TemplateError(error?.message || `Ошибка в функции ${node.name}()`);
      }
    }
    default:
      throw new TemplateError("Неподдерживаемое выражение");
  }
}
