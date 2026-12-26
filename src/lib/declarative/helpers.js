export class TemplateError extends Error {
  constructor(message) {
    super(message);
    this.name = "TemplateError";
  }
}

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

const MONTHS_SHORT = [
  "янв.",
  "февр.",
  "мар.",
  "апр.",
  "мая",
  "июн.",
  "июл.",
  "авг.",
  "сент.",
  "окт.",
  "нояб.",
  "дек.",
];

const WEEKDAYS = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
];

const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

export function valueToString(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(valueToString).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatDate(fmt = "DD.MM.YYYY", date = new Date()) {
  const parts = {
    YYYY: String(date.getFullYear()),
    YY: String(date.getFullYear()).slice(-2),
    MMMM: MONTHS[date.getMonth()],
    MMM: MONTHS_SHORT[date.getMonth()],
    MM: pad2(date.getMonth() + 1),
    M: String(date.getMonth() + 1),
    DD: pad2(date.getDate()),
    D: String(date.getDate()),
    dddd: WEEKDAYS[date.getDay()],
    dd: WEEKDAYS_SHORT[date.getDay()],
    HH: pad2(date.getHours()),
    H: String(date.getHours()),
    mm: pad2(date.getMinutes()),
    ss: pad2(date.getSeconds()),
  };
  return String(fmt).replace(
    /YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|dd|HH|H|mm|ss/g,
    (token) => parts[token] ?? token
  );
}

function numberArg(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new TemplateError(`Функция ${name}() ожидает число`);
  return n;
}

export const DEFAULT_HELPERS = {
  date(fmt) {
    return formatDate(fmt === undefined ? "DD.MM.YYYY" : String(fmt));
  },
  time(fmt) {
    return formatDate(fmt === undefined ? "HH:mm" : String(fmt));
  },
  pick(...args) {
    const items = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    if (!items.length) throw new TemplateError("pick() ожидает хотя бы один вариант");
    return items[Math.floor(Math.random() * items.length)];
  },
  random(min, max) {
    const a = numberArg(min, "random");
    const b = numberArg(max, "random");
    const lo = Math.ceil(Math.min(a, b));
    const hi = Math.floor(Math.max(a, b));
    return Math.floor(Math.random() * (hi - lo + 1)) + lo;
  },
  plural(n, one, few, many) {
    const count = Math.abs(Number(n));
    if (!Number.isFinite(count)) {
      throw new TemplateError("plural() ожидает число первым аргументом");
    }
    const mod100 = count % 100;
    const mod10 = count % 10;
    if (mod100 > 10 && mod100 < 20) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
  },
  upper(value) {
    return valueToString(value).toUpperCase();
  },
  lower(value) {
    return valueToString(value).toLowerCase();
  },
  trim(value) {
    return valueToString(value).trim();
  },
  repeat(value, count) {
    const n = Math.max(0, Math.min(500, Math.floor(numberArg(count, "repeat"))));
    return valueToString(value).repeat(n);
  },
  len(value) {
    if (Array.isArray(value)) return value.length;
    if (value === null || value === undefined) return 0;
    if (typeof value === "object") return Object.keys(value).length;
    return String(value).length;
  },
  join(list, sep = ", ") {
    if (!Array.isArray(list)) throw new TemplateError("join() ожидает список");
    return list.map(valueToString).join(String(sep));
  },
};
