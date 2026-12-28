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
export const near = (want: string, names: string[], most = Number.POSITIVE_INFINITY) =>
  names
    .map((name) => ({ name, far: distance(want, name) }))
    .filter((x) => x.far <= most)
    .sort((a, b) => a.far - b.far)
    .slice(0, 6)
    .map((x) => x.name);
/** People reach for these words when they mean "filled in". */
export const blankHint = (src: string) =>
  /\b(has|exists|is|null|empty|isblank|isnull)\b|\bblank\(\s*\)/i.test(src)
    ? " To ask if something is filled in, write not blank(price)."
    : "";
const AGGREGATES = ["sum", "count", "earliest", "latest", "min", "max", "first", "last"] as const;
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
      from: Plain | undefined;
      to: Plain | undefined;
      where: Plain | undefined;
      by: string | undefined;
      alsoBy?: string;
      each: Plain | undefined;
    }
  | { op: "call"; fn: string; args: Plain[] };
export function parse(src: string, place: string): Plain {
  if (src.length > 2000)
    throw new Problem(place, "This formula is too long. Split it into values.", [
      'values: { part: "a + b", total: "part + c" }',
    ]);
  const toks: { k: string; v: string }[] = [];
  const re =
    /\s*(?:('(?:[^'])*')|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z_0-9]*)|(<=|>=|!=|[=<>+\-*/(),.]))/y;
  let at = 0;
  while (src.slice(at).trim()) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) {
      const bad = src.slice(at).trim();
      if (bad.startsWith('"'))
        throw new Problem(place, `Put text in single quotes, not double quotes, in: ${src}`, [
          "stage = 'done'",
        ]);
      if (bad.startsWith("&&"))
        throw new Problem(place, `Write \`and\` instead of \`&&\` in: ${src}`, [
          "stage = 'open' and total > 0",
        ]);
      if (bad.startsWith("||"))
        throw new Problem(place, `Write \`or\` instead of \`||\` in: ${src}`, [
          "stage = 'done' or stage = 'cancelled'",
        ]);
      if (bad.startsWith("!"))
        throw new Problem(
          place,
          `Write \`not\` instead of \`!\` (and \`!=\` for not equal) in: ${src}`,
          ["not blank(field)", "stage != 'done'"],
        );
      if (bad.startsWith("%"))
        throw new Problem(
          place,
          `There is no \`%\` operator; multiply by a decimal instead, in: ${src}`,
          ["round(subtotal * 0.18)"],
        );
      if (bad.startsWith("["))
        throw new Problem(place, `Use parentheses with \`in\`, not square brackets, in: ${src}`, [
          "stage in ('open', 'waiting')",
        ]);
      if (bad.startsWith("?") || bad.startsWith(":"))
        throw new Problem(
          place,
          `Write \`if(test, when_true, when_false)\` instead of \`? :\` in: ${src}`,
          ["if(paid >= total, 'yes', 'no')"],
        );
      throw new Problem(
        place,
        `Can't read "${bad.slice(0, 20)}" in: ${src}. Put text in single quotes and use \`and\`, \`or\`, \`not\`.`,
        ["stage = 'done'", "not blank(field)"],
      );
    }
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
    if (!is(v)) {
      const where = toks[i] ? `before "${toks[i]!.v}"` : "at the end";
      if (v === ")" && toks[i]?.v === "on")
        throw new Problem(place, `Put \`on <date>\` before \`where\` in: ${src}`, [
          "sum(payments.amount on paid_on where stage = 'paid')",
        ]);
      if (v === ")" && toks[i]?.v === ",")
        throw new Problem(
          place,
          `Expected ")" ${where} in: ${src}. Aggregates take one kind and an optional \`where\`.`,
          ["sum(items.amount where stage = 'paid')", "count(items where stage = 'open')"],
        );
      throw new Problem(place, `Expected "${v}" ${where} in: ${src}`, [
        v === "(" ? "stage in ('open', 'waiting')" : "if(stage = 'done', 'yes', 'no')",
      ]);
    }
    i++;
  };
  const id = () => {
    if (toks[i]?.k !== "id") {
      if (toks[i]?.v === "=")
        throw new Problem(place, `Write one \`=\` for equality, not \`==\`, in: ${src}`, [
          "stage = 'done'",
        ]);
      if (toks[i]?.v === ">" && toks[i - 1]?.v === "<")
        throw new Problem(place, `Write \`!=\` instead of \`<>\` in: ${src}`, ["stage != 'done'"]);
      if (toks[i]?.v === "*")
        throw new Problem(place, `Name the kind to count instead of \`*\` in: ${src}`, [
          "count(items)",
          "count(items where stage = 'open')",
        ]);
      const hint = blankHint(src);
      throw new Problem(
        place,
        `Expected a name in: ${src}${hint}`,
        hint ? ["not blank(price)", "blank(price)"] : ["field > 0", "stage = 'done'"],
      );
    }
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
        if (toks[i]?.k !== "str")
          throw new Problem(place, `"in" needs single-quoted choices in: ${src}`, [
            "stage in ('open', 'waiting')",
          ]);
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
      throw new Problem(place, "This formula is nested too deep. Split it into values.", [
        'values: { part: "a + b", total: "part + c" }',
      ]);
    const x = inner();
    depth--;
    return x;
  };
  const prim = (): Plain => deeper(primary);
  const primary = (): Plain => {
    const t = toks[i];
    if (!t)
      throw new Problem(place, `The formula ends too soon: ${src}`, [
        "stage = 'done'",
        "count(items where stage = 'open')",
      ]);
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
        let item: string | undefined,
          on: Plain | undefined,
          from: Plain | undefined,
          to: Plain | undefined,
          where: Plain | undefined,
          by: string | undefined,
          alsoBy: string | undefined,
          each: Plain | undefined;
        if (is(".")) {
          i++;
          item = id();
        }
        const span = `${fn}(${kind}${item ? `.${item}` : ""} on day from start to end)`;
        const grouped = `sum(${kind}.${item ?? "amount"} by tax_rate as round(${item ?? "amount"} * tax_rate / 100))`;
        const seen = new Set<string>();
        const word = (name: string) => {
          if (seen.has(name))
            throw new Problem(place, `\`${name}\` is written twice in: ${src}`, [span]);
          seen.add(name);
          i++;
        };
        const PARTS = ["on", "from", "to", "where", "by", "as"];
        const missing = (what: string, after: string, fit: string) => {
          // A field may be called "from" or "to": it is one when the sentence goes on after it.
          const next = toks[i + 1]?.v;
          const isNamed =
            after === "from"
              ? next === "to"
              : next === ")" || (next !== undefined && PARTS.slice(3).includes(next));
          if (toks[i] === undefined || is(")") || (PARTS.some(is) && !isNamed))
            throw new Problem(place, `Expected ${what} after "${after}" in: ${src}.`, [fit]);
        };
        while (!is(")")) {
          if ((is("on") || is("from")) && where)
            throw new Problem(place, `Put \`on <date>\` before \`where\` in: ${src}`, [
              "sum(payments.amount on paid_on where stage = 'paid')",
            ]);
          if (is("on")) {
            word("on");
            on = prim();
          } else if (is("from")) {
            word("from");
            missing("a start date", "from", span);
            from = add();
            if (!is("to"))
              throw new Problem(place, `Expected "to" after "from" in: ${src}.`, [span]);
            i++;
            missing("an end date", "to", span);
            to = add();
          } else if (is("where")) {
            word("where");
            where = or();
          } else if (is("by")) {
            word("by");
            missing("a field name", "by", grouped);
            by = id();
            if (is(",")) {
              i++;
              alsoBy = id();
            }
            if (!is("as"))
              throw new Problem(place, `Expected "as" after "by ${by}" in: ${src}.`, [grouped]);
            i++;
            missing("a formula", "as", grouped);
            each = or();
          } else {
            const at = toks[i] ? `before "${toks[i]!.v}"` : "at the end";
            throw new Problem(
              place,
              `Expected ")" ${at} in: ${src}. A sum takes one kind, then \`on\`, \`from ... to ...\`, \`where\` or \`by ... as ...\`.`,
              ["sum(items.amount where stage = 'paid')", "count(items where stage = 'open')"],
            );
          }
        }
        take(")");
        return {
          op: "agg",
          fn,
          kind,
          item,
          on,
          from,
          to,
          where,
          by,
          ...(alsoBy ? { alsoBy } : {}),
          each,
        };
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
  if (i < toks.length) {
    const left = toks
      .slice(i)
      .map((t) => t.v)
      .join(" ");
    if (/^(?:then|else)\b/i.test(left) || /^case\b/i.test(src.trim()))
      throw new Problem(
        place,
        `Write \`if(test, when_true, when_false)\` instead of "${left.slice(0, 20)}" in: ${src}`,
        ["if(stage = 'done', 'yes', 'no')"],
      );
    if (toks[i]?.v === ">" && toks[i - 1]?.v === "<")
      throw new Problem(place, `Write \`!=\` instead of \`<>\` in: ${src}`, ["stage != 'done'"]);
    if (/^(?:<=|>=|!=|=|<|>)/.test(left))
      throw new Problem(place, `Split chained comparisons with \`and\` in: ${src}`, [
        "x >= 0 and x <= 10",
      ]);
    const hint = blankHint(src);
    throw new Problem(
      place,
      `Left over: "${left}" in: ${src}${hint}`,
      hint ? ["blank(field)", "not blank(field)"] : ["stage = 'open' and total > 0"],
    );
  }
  return x;
}
