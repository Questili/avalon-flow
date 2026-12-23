import {
  avalonSpaceDayIn,
  type AvalonComputedField,
  type AvalonMoney,
  type AvalonSpaceField,
  type AvalonSpaceValue,
  type AvalonSpaceValues,
} from "@t3tools/contracts";

const yes = (value: boolean) => (value ? "yes" : "no");

const money = (value: AvalonSpaceValue): value is AvalonMoney =>
  typeof value === "object" && value !== null && "minor" in value;

const truth = (value: AvalonSpaceValue) => value === "yes" || value === "no";

function evaluate(
  op: AvalonComputedField["op"],
  args: readonly AvalonSpaceValue[],
  now: number,
  day: (ms: number) => number,
): AvalonSpaceValue {
  const [a, b, c] = args;
  if (a == null || args.includes(null)) return null;
  if (op === "days_since" || op === "days_until" || op === "is_overdue") {
    if (args.length !== 1 || typeof a !== "string" || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(a))
      return null;
    const time = Date.parse(a);
    if (!Number.isFinite(time)) return null;
    const delta = (a.length === 10 ? Math.floor(time / 86400000) : day(time)) - day(now);
    return op === "days_since" ? -delta : op === "days_until" ? delta : yes(delta < 0);
  }
  if (op === "if") return args.length === 3 && truth(a) ? ((a === "yes" ? b : c) ?? null) : null;
  if (op === "round") {
    const places = b ?? 0;
    if (
      args.length > 2 ||
      typeof a !== "number" ||
      typeof places !== "number" ||
      !Number.isInteger(places) ||
      places < 0 ||
      places > 8
    )
      return null;
    return Math.round(a * 10 ** places) / 10 ** places;
  }
  if (args.length !== 2 || b == null) return null;
  if (op === "and" || op === "or")
    return truth(a) && truth(b)
      ? yes(op === "and" ? a === "yes" && b === "yes" : a === "yes" || b === "yes")
      : null;
  if (money(a) && money(b) && a.currency !== b.currency) return null;
  const x = money(a) ? a.minor : a;
  const y = money(b) ? b.minor : b;
  if (op === "eq" || op === "ne" || op === "gt" || op === "gte" || op === "lt" || op === "lte") {
    if (typeof x === "object" || typeof y === "object" || typeof x !== typeof y) return null;
    switch (op) {
      case "eq":
        return yes(x === y);
      case "ne":
        return yes(x !== y);
      case "gt":
        return yes(x > y);
      case "gte":
        return yes(x >= y);
      case "lt":
        return yes(x < y);
      case "lte":
        return yes(x <= y);
    }
  }
  if (typeof x !== "number" || typeof y !== "number") return null;
  if (
    (op === "div" && (y === 0 || money(b))) ||
    (op === "mul" && money(a) && money(b)) ||
    ((op === "add" || op === "sub") && money(a) !== money(b))
  )
    return null;
  const n = op === "add" ? x + y : op === "sub" ? x - y : op === "mul" ? x * y : x / y;
  const currency = money(a) ? a.currency : money(b) ? b.currency : null;
  if (!currency) return n;
  const minor = Math.round(n);
  return Number.isSafeInteger(minor) ? { minor, currency } : null;
}

/** Compile against projected metadata; evaluate eagerly against only the projected row.
 * Even an unselected branch cannot be used as a probe for a redacted input. */
export function computation(
  fields: readonly AvalonSpaceField[],
  specs: readonly AvalonComputedField[] | undefined,
) {
  const available = new Set(fields.map((f) => f.name));
  const derived: AvalonSpaceField[] = [];
  const steps: AvalonComputedField[] = [];
  for (const spec of specs ?? []) {
    if (
      available.has(spec.name) ||
      spec.name.startsWith("xSpace") ||
      spec.args.some((arg) => typeof arg === "object" && !available.has(arg.field))
    )
      continue;
    available.add(spec.name);
    steps.push(spec);
    derived.push({
      name: spec.name,
      label: spec.label,
      kind: spec.kind,
      writes: false,
      ...(spec.kind === "choice"
        ? {
            options: [
              { id: "yes", name: "Yes" },
              { id: "no", name: "No" },
            ],
          }
        : {}),
    });
  }
  return {
    fields: [...fields, ...derived],
    names: derived.map((f) => f.name),
    apply(values: AvalonSpaceValues, now: number, zone: string) {
      if (!steps.length) return values;
      const out = { ...values };
      for (const step of steps) {
        const args = step.args.map((arg) =>
          typeof arg !== "object"
            ? arg
            : Object.hasOwn(out, arg.field)
              ? (out[arg.field] ?? null)
              : null,
        );
        const v = evaluate(step.op, args, now, avalonSpaceDayIn(zone));
        out[step.name] = (
          step.kind === "money"
            ? money(v)
            : step.kind === "number"
              ? typeof v === "number" && Number.isFinite(v)
              : step.kind === "choice"
                ? truth(v)
                : typeof v === "string"
        )
          ? v
          : null;
      }
      return out;
    },
  };
}
