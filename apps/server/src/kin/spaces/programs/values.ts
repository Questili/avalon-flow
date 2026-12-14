import { MINUTE_MS, DAY_MS } from "../../durations.ts";
import { PROCESS_LIMITS, type Term, type Value, type Values } from "./model.ts";

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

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
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDay =
    month === 2
      ? isLeap
        ? 29
        : 28
      : month === 4 || month === 6 || month === 9 || month === 11
        ? 30
        : 31;
  return day <= maxDay;
}

function parseDateMs(value: Value): number {
  if (typeof value === "number") {
    return normalizeNumber(value);
  }
  if (typeof value !== "string") {
    throw new Error("Calculation 'daysBetween' requires valid dates");
  }
  const dateOnly = ISO_DATE_ONLY.exec(value);
  if (dateOnly !== null) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new Error("Calculation 'daysBetween' requires valid dates");
    }
    return Date.UTC(year, month - 1, day);
  }

  const dateTime = ISO_DATE_TIME.exec(value);
  if (dateTime !== null) {
    const year = Number(dateTime[1]);
    const month = Number(dateTime[2]);
    const day = Number(dateTime[3]);
    const hour = Number(dateTime[4]);
    const minute = Number(dateTime[5]);
    const second = dateTime[6] !== undefined ? Number(dateTime[6]) : 0;
    const frac = dateTime[7] !== undefined ? Number(`0.${dateTime[7]}`) * 1000 : 0;
    if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
      throw new Error("Calculation 'daysBetween' requires valid dates");
    }
    const baseMs = Date.UTC(year, month - 1, day, hour, minute, second) + frac;
    const tz = dateTime[8]!;
    if (tz === "Z") {
      return normalizeNumber(baseMs);
    }
    const sign = dateTime[9] === "+" ? 1 : -1;
    const tzHours = Number(dateTime[10]);
    const tzMinutes = Number(dateTime[11]);
    if (tzHours > 23 || tzMinutes > 59) {
      throw new Error("Calculation 'daysBetween' requires valid dates");
    }
    const offsetMs = sign * (tzHours * 60 + tzMinutes) * MINUTE_MS;
    return normalizeNumber(baseMs - offsetMs);
  }

  throw new Error("Calculation 'daysBetween' requires valid dates");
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

  if (hasField) {
    const fieldName = term.field;
    if (
      typeof fieldName !== "string" ||
      fieldName.length === 0 ||
      fieldName.length > PROCESS_LIMITS.maxNameLength
    ) {
      throw new Error("Field reference is invalid");
    }
    if (!Object.hasOwn(fields, fieldName)) {
      return null;
    }
    return assertValidValue(fields[fieldName]);
  }

  if (hasVariable) {
    const variableName = term.variable;
    if (
      typeof variableName !== "string" ||
      variableName.length === 0 ||
      variableName.length > PROCESS_LIMITS.maxNameLength
    ) {
      throw new Error("Variable reference is invalid");
    }
    if (!Object.hasOwn(variables, variableName)) {
      return null;
    }
    return assertValidValue(variables[variableName]);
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
    case "add": {
      assertMinArity(values, op, 2);
      let acc = assertNumberOperand(evalChild(values[0]!), op);
      for (let i = 1; i < values.length; i += 1) {
        acc = normalizeNumber(acc + assertNumberOperand(evalChild(values[i]!), op));
      }
      return acc;
    }

    case "subtract": {
      assertArity(values, op, 2);
      const left = assertNumberOperand(evalChild(values[0]!), op);
      const right = assertNumberOperand(evalChild(values[1]!), op);
      return normalizeNumber(left - right);
    }

    case "multiply": {
      assertMinArity(values, op, 2);
      let acc = assertNumberOperand(evalChild(values[0]!), op);
      for (let i = 1; i < values.length; i += 1) {
        acc = normalizeNumber(acc * assertNumberOperand(evalChild(values[i]!), op));
      }
      return acc;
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

    case "equal": {
      assertArity(values, op, 2);
      return evalChild(values[0]!) === evalChild(values[1]!);
    }

    case "notEqual": {
      assertArity(values, op, 2);
      return evalChild(values[0]!) !== evalChild(values[1]!);
    }

    case "less": {
      assertArity(values, op, 2);
      return (
        assertNumberOperand(evalChild(values[0]!), op) <
        assertNumberOperand(evalChild(values[1]!), op)
      );
    }

    case "greater": {
      assertArity(values, op, 2);
      return (
        assertNumberOperand(evalChild(values[0]!), op) >
        assertNumberOperand(evalChild(values[1]!), op)
      );
    }

    case "atLeast": {
      assertArity(values, op, 2);
      return (
        assertNumberOperand(evalChild(values[0]!), op) >=
        assertNumberOperand(evalChild(values[1]!), op)
      );
    }

    case "atMost": {
      assertArity(values, op, 2);
      return (
        assertNumberOperand(evalChild(values[0]!), op) <=
        assertNumberOperand(evalChild(values[1]!), op)
      );
    }

    case "all": {
      assertMinArity(values, op, 1);
      for (const child of values) {
        if (!assertBooleanOperand(evalChild(child), op)) {
          return false;
        }
      }
      return true;
    }

    case "any": {
      assertMinArity(values, op, 1);
      for (const child of values) {
        if (assertBooleanOperand(evalChild(child), op)) {
          return true;
        }
      }
      return false;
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
