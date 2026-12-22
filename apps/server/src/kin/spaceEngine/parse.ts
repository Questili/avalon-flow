// Formula text to a plain tree. Names and types are looked up later, in lang.ts.
// Thrown and caught inside one compile; it never reaches an Effect.
// oxlint-disable-next-line effecttsgo/extends-native-error -- caught by compile and returned as a value
export class Problem extends Error {
  place: string;
  fits: string[];
  constructor(place: string, say: string, fits: string[] = []) {
    super(say);
    this.place = place;
    this.fits = fits;
  }
}

/** How many letters differ, so a misspelt name brings up the ones it is closest to. */
const distance = (a: string, b: string): number => {
  let prior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const swapped = prior[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(row[j - 1]! + 1, prior[j]! + 1, swapped));
    }
    prior = row;
  }
  return prior[b.length]!;
};
export const near = (want: string, names: string[]) =>
  names
    .map((name) => ({ name, far: distance(want, name) }))
    .sort((a, b) => a.far - b.far)
    .slice(0, 6)
    .map((x) => x.name);
/** People reach for these words when they mean "filled in". */
export const blankHint = (src: string) =>
  /\b(has|exists|is|null|empty|isblank|isnull)\b|\bblank\(\s*\)/i.test(src)
    ? " To ask if something is filled in, write not blank(price)."
    : "";
const AGGREGATES = ["sum", "count", "earliest", "latest"] as const;
export type Plain =
  | { op: "num"; v: number }
  | { op: "str"; v: string }
  | { op: "name"; parts: string[] }
  | { op: "and" | "or" | "has"; a: Plain; b: Plain }
  | { op: "not"; a: Plain }
  | { op: "cmp"; o: "=" | "!=" | "<" | "<=" | ">" | ">="; a: Plain; b: Plain }
  | { op: "bin"; o: "+" | "-" | "*" | "/"; a: Plain; b: Plain }
  | { op: "in"; not: boolean; a: Plain; of: string[] }
  | {
      op: "agg";
      fn: (typeof AGGREGATES)[number];
      kind: string;
      item: string | undefined;
      on: Plain | undefined;
      where: Plain | undefined;
    }
  | { op: "call"; fn: string; args: Plain[] };
export function parse(src: string, place: string): Plain {
  if (src.length > 2000)
    throw new Problem(place, "This formula is too long. Split it into values.");
  const toks: { k: string; v: string }[] = [];
  const re =
    /\s*(?:('(?:[^'])*')|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z_0-9]*)|(<=|>=|!=|[=<>+\-*/(),.]))/y;
  let at = 0;
  while (src.slice(at).trim()) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m)
      throw new Problem(place, `Can't read "${src.slice(at).trim().slice(0, 20)}" in: ${src}`);
    toks.push(
      m[1] !== undefined
        ? { k: "str", v: m[1].slice(1, -1) }
        : m[2] !== undefined
          ? { k: "num", v: m[2] }
          : m[3] !== undefined
            ? { k: "id", v: m[3] }
            : { k: "sym", v: m[4]! },
    );
    at = re.lastIndex;
  }
  let i = 0;
  const is = (v: string) => toks[i]?.k !== "str" && toks[i]?.v === v;
  const take = (v: string) => {
    if (!is(v))
      throw new Problem(
        place,
        `Expected "${v}" ${toks[i] ? `before "${toks[i]!.v}"` : "at the end"} in: ${src}`,
      );
    i++;
  };
  const id = () => {
    if (toks[i]?.k !== "id")
      throw new Problem(place, `Expected a name in: ${src}${blankHint(src)}`);
    return toks[i++]!.v;
  };
  const or = (): Plain => {
    let a = and();
    while (is("or")) {
      i++;
      a = { op: "or", a, b: and() };
    }
    return a;
  };
  const and = (): Plain => {
    let a = not();
    while (is("and")) {
      i++;
      a = { op: "and", a, b: not() };
    }
    return a;
  };
  const not = (): Plain => {
    if (is("not")) {
      i++;
      return { op: "not", a: deeper(not) };
    }
    return cmp();
  };
  const cmp = (): Plain => {
    const a = add();
    for (const o of ["<=", ">=", "!=", "=", "<", ">"] as const)
      if (is(o)) {
        i++;
        return { op: "cmp", o, a, b: add() };
      }
    if (is("has")) {
      i++;
      return { op: "has", a, b: add() };
    }
    let neg = false;
    if (is("not") && toks[i + 1]?.v === "in") {
      neg = true;
      i++;
    }
    if (is("in")) {
      i++;
      take("(");
      const of: string[] = [];
      do {
        if (toks[i]?.k !== "str") throw new Problem(place, `"in" needs quoted choices in: ${src}`);
        of.push(toks[i++]!.v);
      } while (is(",") && ++i);
      take(")");
      return { op: "in", not: neg, a, of };
    }
    return a;
  };
  const add = (): Plain => {
    let a = mul();
    while (is("+") || is("-")) {
      const o = toks[i++]!.v as "+" | "-";
      a = { op: "bin", o, a, b: mul() };
    }
    return a;
  };
  const mul = (): Plain => {
    let a = prim();
    while (is("*") || is("/")) {
      const o = toks[i++]!.v as "*" | "/";
      a = { op: "bin", o, a, b: prim() };
    }
    return a;
  };
  let depth = 0;
  const deeper = (inner: () => Plain): Plain => {
    if (++depth > 40)
      throw new Problem(place, "This formula is nested too deep. Split it into values.");
    const x = inner();
    depth--;
    return x;
  };
  const prim = (): Plain => deeper(primary);
  const primary = (): Plain => {
    const t = toks[i];
    if (!t) throw new Problem(place, `The formula ends too soon: ${src}`);
    if (is("(")) {
      i++;
      const x = or();
      take(")");
      return x;
    }
    if (is("-")) {
      i++;
      return { op: "bin", o: "-", a: { op: "num", v: 0 }, b: prim() };
    }
    if (t.k === "num") {
      i++;
      return { op: "num", v: Number(t.v) };
    }
    if (t.k === "str") {
      i++;
      return { op: "str", v: t.v };
    }
    const name = id();
    if (is("(")) {
      i++;
      const fn = AGGREGATES.find((f) => f === name);
      if (fn) {
        const kind = id();
        let item: string | undefined, on: Plain | undefined, where: Plain | undefined;
        if (is(".")) {
          i++;
          item = id();
        }
        if (is("on")) {
          i++;
          on = prim();
        }
        if (is("where")) {
          i++;
          where = or();
        }
        take(")");
        return { op: "agg", fn, kind, item, on, where };
      }
      const args = [or()];
      while (is(",")) {
        i++;
        args.push(or());
      }
      take(")");
      return { op: "call", fn: name, args };
    }
    const parts = [name];
    while (is(".")) {
      i++;
      parts.push(id());
    }
    return { op: "name", parts };
  };
  const x = or();
  if (i < toks.length)
    throw new Problem(
      place,
      `Left over: "${toks
        .slice(i)
        .map((t) => t.v)
        .join(" ")}" in: ${src}${blankHint(src)}`,
    );
  return x;
}
