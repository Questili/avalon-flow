import { MINUTE_MS, DAY_MS } from "../../durations.ts";
import { PROCESS_LIMITS, type Term, type Value, type Values } from "./model.ts";

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2})))?$/;
const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const NUM_COMPARE: Readonly<Record<string, (a: number, b: number) => boolean>> = {
  less: (a, b) => a < b,
  greater: (a, b) => a > b,
  atLeast: (a, b) => a >= b,
  atMost: (a, b) => a <= b,
};

export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export function defineOwnValue(target: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeNumber(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("Number value must be finite");
  }
  return value === 0 ? 0 : value;
}

export function assertValidValue(value: unknown): Value {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return normalizeNumber(value);
  }
  if (typeof value === "string") {
    if (value.length > PROCESS_LIMITS.maxStringLength) {
      throw new Error("String length limit exceeded");
    }
    return value;
  }
  throw new Error("Invalid value");
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return day <= (month === 2 && isLeap ? 29 : MONTH_DAYS[month]!);
}

function parseDateMs(value: Value): number {
  if (typeof value === "number") return normalizeNumber(value);
  const badDate = () => new Error("Calculation 'daysBetween' requires valid dates");
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (match === null) throw badDate();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) throw badDate();
  if (match[4] === undefined) return Date.UTC(year, month - 1, day);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const frac = match[7] !== undefined ? Number(`0.${match[7]}`) * 1000 : 0;
  if (hour > 23 || minute > 59 || second > 59) throw badDate();
  const baseMs = Date.UTC(year, month - 1, day, hour, minute, second) + frac;
  if (match[8] === "Z") return normalizeNumber(baseMs);
  const tzHours = Number(match[10]);
  const tzMinutes = Number(match[11]);
  if (tzHours > 23 || tzMinutes > 59) throw badDate();
  const sign = match[9] === "+" ? 1 : -1;
  return normalizeNumber(baseMs - sign * (tzHours * 60 + tzMinutes) * MINUTE_MS);
}

function assertNumberOperand(value: Value, op: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Calculation '${op}' requires finite numbers`);
  }
  return value;
}

function assertBooleanOperand(value: Value, op: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`Calculation '${op}' requires booleans`);
  }
  return value;
}

function assertStringOperand(value: Value, op: string): string {
  if (typeof value !== "string") {
    throw new Error(`Calculation '${op}' requires strings`);
  }
  return value;
}

function assertArity(values: readonly Term[], op: string, exact: number): void {
  if (values.length !== exact) {
    throw new Error(`Calculation '${op}' requires ${exact} value${exact === 1 ? "" : "s"}`);
  }
}

function assertMinArity(values: readonly Term[], op: string, min: number): void {
  if (values.length < min) {
    throw new Error(`Calculation '${op}' requires at least ${min} value${min === 1 ? "" : "s"}`);
  }
}

function evaluateNode(
  term: unknown,
  fields: Values,
  variables: Values,
  depth: number,
  counter: { nodes: number },
): Value {
  if (depth > PROCESS_LIMITS.maxTermDepth) {
    throw new Error("Expression depth limit exceeded");
  }
  counter.nodes += 1;
  if (counter.nodes > PROCESS_LIMITS.maxTermNodes) {
    throw new Error("Expression size limit exceeded");
  }

  if (
    term === null ||
    typeof term === "boolean" ||
    typeof term === "number" ||
    typeof term === "string"
  ) {
    return assertValidValue(term);
  }

  if (!isPlainObject(term)) {
    throw new Error("Invalid term");
  }

  const hasField = Object.hasOwn(term, "field");
  const hasVariable = Object.hasOwn(term, "variable");
  const hasCalculation = Object.hasOwn(term, "calculation");
  const kindCount = Number(hasField) + Number(hasVariable) + Number(hasCalculation);
  if (kindCount !== 1) {
    throw new Error("Invalid term");
  }

  if (hasField || hasVariable) {
    const name = hasField ? term.field : term.variable;
    if (
      typeof name !== "string" ||
      name.length === 0 ||
      name.length > PROCESS_LIMITS.maxNameLength
    ) {
      throw new Error(`${hasField ? "Field" : "Variable"} reference is invalid`);
    }
    const source = hasField ? fields : variables;
    return Object.hasOwn(source, name) ? assertValidValue(source[name]) : null;
  }

  const op = term.calculation;
  const rawValues = term.values;
  if (typeof op !== "string" || !Array.isArray(rawValues)) {
    throw new Error("Invalid calculation");
  }
  const values = rawValues as readonly Term[];
  const evalChild = (child: Term): Value =>
    evaluateNode(child, fields, variables, depth + 1, counter);

  switch (op) {
    case "add":
    case "multiply": {
      assertMinArity(values, op, 2);
      let acc = assertNumberOperand(evalChild(values[0]!), op);
      for (let i = 1; i < values.length; i += 1) {
        const next = assertNumberOperand(evalChild(values[i]!), op);
        acc = normalizeNumber(op === "add" ? acc + next : acc * next);
      }
      return acc;
    }

    case "subtract": {
      assertArity(values, op, 2);
      const left = assertNumberOperand(evalChild(values[0]!), op);
      const right = assertNumberOperand(evalChild(values[1]!), op);
      return normalizeNumber(left - right);
    }

    case "divide": {
      assertArity(values, op, 2);
      const left = assertNumberOperand(evalChild(values[0]!), op);
      const right = assertNumberOperand(evalChild(values[1]!), op);
      if (right === 0) {
        throw new Error("Cannot divide by zero");
      }
      return normalizeNumber(left / right);
    }

    case "join": {
      assertMinArity(values, op, 1);
      let out = "";
      for (const child of values) {
        const evaluated = evalChild(child);
        const part = evaluated === null ? "" : String(evaluated);
        if (out.length + part.length > PROCESS_LIMITS.maxStringLength) {
          throw new Error("String length limit exceeded");
        }
        out += part;
      }
      return out;
    }

    case "equal":
    case "notEqual": {
      assertArity(values, op, 2);
      const same = evalChild(values[0]!) === evalChild(values[1]!);
      return op === "equal" ? same : !same;
    }

    case "less":
    case "greater":
    case "atLeast":
    case "atMost": {
      assertArity(values, op, 2);
      return NUM_COMPARE[op]!(
        assertNumberOperand(evalChild(values[0]!), op),
        assertNumberOperand(evalChild(values[1]!), op),
      );
    }

    case "all":
    case "any": {
      assertMinArity(values, op, 1);
      const stopOn = op === "any";
      for (const child of values) {
        if (assertBooleanOperand(evalChild(child), op) === stopOn) return stopOn;
      }
      return !stopOn;
    }

    case "not": {
      assertArity(values, op, 1);
      return !assertBooleanOperand(evalChild(values[0]!), op);
    }

    case "contains": {
      assertArity(values, op, 2);
      const haystack = assertStringOperand(evalChild(values[0]!), op);
      const needle = assertStringOperand(evalChild(values[1]!), op);
      return haystack.includes(needle);
    }

    case "daysBetween": {
      assertArity(values, op, 2);
      const fromMs = parseDateMs(evalChild(values[0]!));
      const toMs = parseDateMs(evalChild(values[1]!));
      return normalizeNumber((toMs - fromMs) / DAY_MS);
    }

    default:
      throw new Error("Unsupported calculation");
  }
}

export function evaluate(term: Term, fields: Values, variables: Values): Value {
  if (!isPlainObject(fields)) {
    throw new Error("Fields must be an object");
  }
  if (!isPlainObject(variables)) {
    throw new Error("Variables must be an object");
  }
  return evaluateNode(term, fields, variables, 0, { nodes: 0 });
}

export function evaluateBoolean(
  term: Term,
  fields: Values,
  variables: Values,
  label: string,
): boolean {
  const result = evaluate(term, fields, variables);
  if (typeof result !== "boolean") {
    throw new Error(`${label} must evaluate to a boolean`);
  }
  return result;
}
