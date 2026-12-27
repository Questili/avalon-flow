// formula.ts: writes a formula's tree back as words, for telling its author what an example should settle.
import type { Node } from "./lang.ts";

const wrap = (n: Node): string =>
  n.op === "and" || n.op === "or" || n.op === "bin" || n.op === "cmp" ? `(${print(n)})` : print(n);
const quoted = (of: ReadonlyArray<string>) => of.map((x) => `'${x}'`).join(", ");

export function print(n: Node): string {
  switch (n.op) {
    case "lit":
      return typeof n.v === "string" ? `'${n.v}'` : String(n.v);
    case "today":
    case "now":
    case "me":
    case "stage":
    case "currency":
      return n.op;
    case "company":
      return `company.${n.name}`;
    case "fact":
    case "field":
    case "value":
    case "group":
      return n.name;
    case "via":
      return `${n.link}.${print(n.x)}`;
    case "this":
      return `this.${print(n.x)}`;
    case "bin":
      return `${wrap(n.a)} ${n.o} ${wrap(n.b)}`;
    case "cmp":
      return `${print(n.a)} ${n.o} ${print(n.b)}`;
    case "in":
      return `${print(n.a)} ${n.not ? "not in" : "in"} (${quoted(n.of)})`;
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      return `${n.op}(${print(n.a)}, ${print(n.b)})`;
    case "has":
      return `${print(n.a)} has ${print(n.b)}`;
    case "and":
    case "or":
      return `${wrap(n.a)} ${n.op} ${wrap(n.b)}`;
    case "not":
      return `not ${wrap(n.a)}`;
    case "if":
      return `if(${print(n.c)}, ${print(n.a)}, ${print(n.b)})`;
    case "agg": {
      const item = n.item ? `.${print(n.item)}` : "";
      const on = n.on ? ` on ${print(n.on)}` : "";
      const span = n.from && n.to ? ` from ${print(n.from)} to ${print(n.to)}` : "";
      const grouped =
        n.by && n.each
          ? ` by ${print(n.by)}${n.alsoBy ? `, ${print(n.alsoBy)}` : ""} as ${print(n.each)}`
          : "";
      const isSize = n.item?.ty.t === "num" || n.item?.ty.t === "money";
      const fn = isSize && n.fn === "latest" ? "max" : isSize && n.fn === "earliest" ? "min" : n.fn;
      return `${fn}(${n.kind}${item}${on}${span}${n.where ? ` where ${print(n.where)}` : ""}${grouped})`;
    }
    default:
      return `${n.op}(${"a" in n && typeof n.a === "object" ? print(n.a as Node) : ""})`;
  }
}
