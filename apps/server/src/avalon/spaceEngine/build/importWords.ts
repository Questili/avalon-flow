import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { formatAvalonMoney, AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineTransferCheck } from "@t3tools/contracts/avalonEngineTransfer";
import * as Effect from "effect/Effect";

import { cutText } from "../../text.ts";
import { fold } from "../../work/nameMatch.ts";
import { inside, type C, type CKind, type Node } from "../lang.ts";
import { isOurs, patternOf } from "../serials.ts";
import { amountMarks } from "../service/ownAmounts.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { ABOVE_NAMES, type planImport } from "../transfer/importPlan.ts";
import { inSide, splitTarget } from "../transfer/sides.ts";
import type { Numbers, Outcome, RawRow, Shown } from "../types.ts";
import { currencyOf } from "./records.ts";
import { capital, fieldWord, listed, manyOf, oneOf, stageWord, typeOf } from "./words.ts";

/** What an import comes to, in the few lines its card and its answer have room for. */

type Plan = Effect.Success<ReturnType<typeof planImport>>;
type Dry = Extract<Outcome, { readonly ok: true }>;

const AMOUNTS = 3;
const NAMED = 5;
const ROWS_SAID = 5;
const COLUMNS_SAID = 10;
/** Past this many of one sort, their rows are listed once. */
const ALIKE = 3;
const VALUES_SAID = 12;

const summedIn = new WeakMap<C, ReadonlySet<string>>();
/** Every amount something here adds up over records, as "kind.name": a list's total, or a sum in a formula. */
const summed = (c: C): ReadonlySet<string> => {
  const known = summedIn.get(c);
  if (known !== undefined) return known;
  const out = new Set<string>();
  /** What a sum of this is also a sum of: "sum(total - paid)" adds up both. */
  const parts = (node: Node): void => {
    if (node.op === "field" || node.op === "value") out.add(`${node.kind}.${node.name}`);
    else if (node.op === "round") parts(node.a);
    else if (node.op === "if" || (node.op === "bin" && (node.o === "+" || node.o === "-"))) {
      parts(node.a);
      parts(node.b);
    }
  };
  const look = (node: Node): void => {
    if (node.op === "agg" && node.fn === "sum" && node.item !== undefined) parts(node.item);
    for (const one of inside(node)) look(one);
  };
  for (const { node } of Object.values(c.figures)) look(node);
  for (const { values } of Object.values(c.kinds))
    for (const { node } of Object.values(values)) look(node);
  for (const { kind, total } of c.lists) if (total !== undefined) out.add(`${kind}.${total}`);
  summedIn.set(c, out);
  return out;
};

/**
 * The amounts a kind's own lists show, in the order it defines them; its own amounts where none does.
 * Only those added up elsewhere too: the day rates of 19 cameras come to nothing anybody wants.
 */
const amountsOf = (c: C, kind: string) => {
  const held = c.kinds[kind]!;
  const isMoney = (name: string) =>
    typeOf(c, kind, name)?.t === "money" && summed(c).has(`${kind}.${name}`);
  const inLists = new Set(
    c.lists.flatMap((list) =>
      list.kind === kind ? [...list.show, ...(list.total === undefined ? [] : [list.total])] : [],
    ),
  );
  const fields = Object.keys(held.fields).filter(isMoney);
  const shown = [...fields, ...Object.keys(held.values).filter(isMoney)].filter((name) =>
    inLists.has(name),
  );
  return (shown.length > 0 ? shown : fields).slice(0, AMOUNTS);
};

/** The worked-out amounts a dry run has to say for `importWords`. */
export const amountsShown = (c: C, kinds: ReadonlySet<string>): Shown =>
  Object.fromEntries(
    [...kinds].map((kind) => [
      kind,
      amountsOf(c, kind).filter((name) => c.kinds[kind]!.values[name] !== undefined),
    ]),
  );

export const counted = (c: C, kind: string, count: number) =>
  `${count} ${count === 1 ? oneOf(c.def, kind) : manyOf(c.def, kind)}`;
const andMore = (names: ReadonlyArray<string>, most: number) =>
  names.length <= most
    ? listed(names)
    : `${names.slice(0, most).join(", ")} and ${names.length - most} more`;

/** Money of other records that lowers what one of these is still owed: "payments.amount" of an invoice. */
export const lowersOwed = (c: C, kind: CKind) => {
  const found = new Set<string>();
  const seen = new Set<string>();
  const look = (at: Node, taken: boolean): void => {
    if (at.op === "bin" && at.o === "-") {
      look(at.a, taken);
      look(at.b, true);
      return;
    }
    if (taken && at.op === "agg" && at.fn === "sum" && at.item?.op === "field") {
      const { name } = at.item;
      if (c.kinds[at.kind]?.fields[name]?.ty.t === "money") found.add(inSide(at.kind, name));
    }
    if (taken && at.op === "value" && at.kind === kind.name && !seen.has(at.name)) {
      seen.add(at.name);
      const value = kind.values[at.name];
      if (value !== undefined) look(value.node, true);
    }
    for (const one of inside(at)) look(one, taken);
  };
  for (const { node } of Object.values(kind.values)) look(node, false);
  return [...found];
};
/** The kind a name in `leave` stands for: "payments", or "payments.amount". */
export const sideNamed = (name: string) => splitTarget(name.trim()).side ?? name.trim();

export const importWords = Effect.fn("SpaceImport.words")(function* (
  asker: SpaceAsker,
  c: C,
  plan: Pick<Plan, "check" | "commands" | "numbers" | "rows">,
  dry: Dry,
  skipped: ReadonlyArray<number>,
  /** Their columns the agent says it leaves out. */
  leave: ReadonlyArray<string>,
  note: string | undefined,
) {
  const { check, commands, numbers } = plan;
  const marks = amountMarks();
  const home = asker.home ?? AVALON_NO_CURRENCY;
  const rows = (dry.would ?? []).filter((_, at) => dry.wrote[at]?.as !== undefined);
  const made = new Map(rows.map((row) => [row.id, { currency: row.currency, fields: row.cells }]));
  const known = new Map<string, string | undefined>();
  const unitOf = Effect.fnUntraced(function* (row: RawRow, name: string) {
    const type = typeOf(c, row.kind, name);
    const cur = type?.t === "money" ? type.cur : "home";
    const [first = ""] = cur.slice(1).split(".");
    const key = [row.kind, cur, row.currency, String(row.cells[first] ?? "")].join("\0");
    if (!known.has(key))
      known.set(
        key,
        yield* currencyOf(
          asker.store,
          asker.orgId,
          asker.who,
          home,
          { name, cur },
          { currency: row.currency, fields: row.cells },
          made,
          c,
          undefined,
        ),
      );
    return known.get(key);
  });
  /** "total ₹6,72,417.69, owed ₹2,44,817.69" */
  const sums = Effect.fnUntraced(function* (kind: string, some: ReadonlyArray<RawRow>) {
    const said: Array<string> = [];
    for (const name of amountsOf(c, kind)) {
      const by = new Map<string, number>();
      for (const row of some) {
        const value = row.cells[name];
        const parts =
          typeof value === "number"
            ? [[yield* unitOf(row, name), value] as const]
            : typeof value === "object" && value !== null && !Array.isArray(value)
              ? Object.entries(value)
              : [];
        for (const [unit, minor] of parts)
          if (unit !== undefined && minor !== 0) by.set(unit, (by.get(unit) ?? 0) + minor);
      }
      if (by.size > 0)
        said.push(
          `${fieldWord(c.def, kind, name)} ${marks.mark(
            { kind, field: name, set: ["add"] },
            [...by].map(([unit, minor]) => formatAvalonMoney(minor, unit)).join(" + "),
          )}`,
        );
    }
    return said.length === 0 ? "" : `: ${said.join(", ")}`;
  });

  const byKind = Map.groupBy(rows, (row) => row.kind);
  const main = byKind.get(check.kind) ?? [];
  const lines: Array<string> = [];
  const stages = Map.groupBy(main, (row) => row.stage ?? "");
  const order = c.kinds[check.kind]!.stages;
  for (const [stage, some] of [...stages].toSorted(
    ([one, a], [other, b]) => b.length - a.length || order.indexOf(one) - order.indexOf(other),
  ))
    lines.push(
      `${stage === "" ? capital(counted(c, check.kind, some.length)) : `${some.length} ${stageWord(c.def, check.kind, stage)}`}${yield* sums(check.kind, some)}`,
    );
  // What hangs from the rows is told by what it comes to, whom they name by name.
  const others = [...byKind].filter(([kind]) => kind !== check.kind);
  const hangs = ([kind]: readonly [string, unknown]) =>
    Object.values(c.kinds[kind]!.fields).some(
      ({ d, ty }) => d.need === true && ty.t === "link" && ty.to === check.kind,
    );
  for (const [kind, some] of others.filter(hangs))
    lines.push(`${counted(c, kind, some.length)}${yield* sums(kind, some)}`);
  for (const [kind, some] of others.filter((one) => !hangs(one))) {
    const names = some.flatMap((row) => {
      const [name] = c.kinds[kind]!.title.flatMap((title) => row.cells[title] ?? []);
      return typeof name === "string" ? [name] : [];
    });
    lines.push(
      `${some.length} new ${some.length === 1 ? oneOf(c.def, kind) : manyOf(c.def, kind)}: ${andMore(names, NAMED)}`,
    );
  }
  lines.push(...numbersLine(c, plan.commands, numbers, dry.next ?? {}));
  const checks = goesElsewhere(c, plan.commands, numbers, dry.next ?? {});

  const left = skipped.map((row) => {
    const cells = plan.rows[row - 1]?.cells.map((cell) => cell.trim()).filter(Boolean) ?? [];
    return `row ${row} (${cutText(cells.slice(0, 4).join(", "), 80)})`;
  });
  const beside: Array<string> = [];
  if (left.length > 0) beside.push(`Left out: ${andMore(left, ROWS_SAID)}`);
  const dropped = check.columns.filter(({ header, target }) => target === "skip" && header !== "");
  const kept = new Set([
    ...check.columns.flatMap(({ header, target }) => (target === "skip" ? [] : [fold(header)])),
    ...check.fields.flatMap(({ name, label }) => [fold(name), fold(label)]),
  ]);
  for (const { header } of dropped) kept.delete(fold(header));
  // `leave` may name a whole kind that belongs to these: whoever taps should know none came.
  const added = new Set(commands.flatMap((one) => (one.do === "add" ? [one.kind] : [])));
  const said = new Set(leave.map(sideNamed));
  const sides = lowersOwed(c, c.kinds[check.kind]!).map(sideNamed);
  const none = sides.filter((side) => said.has(side) && !added.has(side));
  if (none.length > 0)
    beside.push(`Not brought in: any ${listed(none.map((side) => manyOf(c.def, side)))}`);
  for (const side of sides) kept.add(fold(side));
  const theirs = [
    ...dropped.flatMap(({ header, sample }) => (sample === "" ? [] : [header])),
    // `leave` may also name a field no row says, which is no column of theirs.
    ...leave.filter((one) => !kept.has(fold(one))),
  ];
  const unread = [...Map.groupBy(theirs, fold).values()].map(([first]) => cutText(first!, 40));
  if (unread.length > 0) beside.push(`Columns not brought in: ${andMore(unread, COLUMNS_SAID)}`);
  if (note !== undefined) beside.push(`Note: ${cutText(note, 600)}`);
  // A sheet's own title is no news to whoever keeps it.
  beside.push(...check.notices.filter((one) => !one.startsWith(ABOVE_NAMES)));
  const count = counted(c, check.kind, main.length);
  return {
    detail: marks.say((beside.length === 0 ? lines : [...lines, "", ...beside]).join("\n")),
    count,
    /** What the card says once they are in, with what most of them come to. */
    added: marks.say(`Added ${count}. ${lines[0]!}`, 160),
    own: marks.sealed(asker.who.id as AvalonPersonId),
    /** For the agent alone, before it leaves the card to them. */
    checks,
  };
});

const broughtNumbers = (commands: Plan["commands"], numbers: Numbers) => {
  const kindOf = new Map(
    commands.flatMap((one) =>
      one.do === "add" && one.as !== undefined ? [[one.as, one.kind]] : [],
    ),
  );
  const brought = new Map<string, Array<string>>();
  for (const [as, given] of Object.entries(numbers))
    for (const [field, text] of Object.entries(given)) {
      const key = `${kindOf.get(as)}.${field}`;
      brought.set(key, [...(brought.get(key) ?? []), text]);
    }
  return brought;
};

/** The number after the highest of these: "NL/26-27/047". */
const onePast = (texts: ReadonlyArray<string>) =>
  texts
    .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1)!
    .replace(/\d+(?=\D*$)/, (n) => String(Number(n) + 1).padStart(n.length, "0"));

/** "NL/26-27/041" and those beside it, as a pattern the app can go on from. */
const patternLike = (texts: ReadonlyArray<string>) => {
  const [like, ...others] = new Set(
    texts.map((one) => {
      const [, before = "", digits = "", after = ""] = /^(.*?)(\d+)(\D*)$/u.exec(one.trim()) ?? [];
      const dated = /\d\d-\d\d/.test(before)
        ? before.replace(/\d\d-\d\d/, "{company_year}")
        : before.replace(/(?<!\d)20\d\d(?!\d)/, "{year}");
      return digits === "" ? "" : `${dated}{${"0".repeat(digits.length)}}${after}`;
    }),
  );
  return like !== undefined && like !== "" && others.length === 0 ? like : undefined;
};

/** Numbers that come in one way while the app would write the next another. */
const goesElsewhere = (
  c: C,
  commands: Plan["commands"],
  numbers: Numbers,
  next: Readonly<Record<string, string>>,
) =>
  [...broughtNumbers(commands, numbers)].flatMap(([key, texts]) => {
    const [kind = "", field = ""] = key.split(".");
    const d = c.kinds[kind]?.fields[field]?.d;
    if (
      d === undefined ||
      next[key] === undefined ||
      texts.some((one) => isOurs(patternOf(d), one))
    )
      return [];
    const like = patternLike(texts);
    const where = `kinds.${kind}.fields.${field}.pattern`;
    return [
      `The next number here would be ${next[key]}, which doesn't go on from theirs. Put that right now, not after they ask: space_draft with set ${like === undefined ? `${where} as theirs are written` : `{"${where}": "${like}"}`}, then space_check and space_publish_ask. Whichever card they tap first, the next is then ${onePast(texts)}.`,
    ];
  });

/** "6 keep their number, NL/26-27/041 to NL/26-27/046. The next one here is NL/26-27/047." */
const numbersLine = (
  c: C,
  commands: Plan["commands"],
  numbers: Numbers,
  next: Readonly<Record<string, string>>,
) => {
  return [...broughtNumbers(commands, numbers)].map(([key, texts]) => {
    const kind = key.slice(0, key.indexOf("."));
    const sorted = texts.toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const range =
      sorted.length === 1 ? `${sorted[0]}` : `${sorted[0]} to ${sorted[sorted.length - 1]}`;
    const then = next[key] === undefined ? "" : `. The next one made here is ${next[key]}`;
    return `${counted(c, kind, sorted.length)} ${sorted.length === 1 ? "keeps its number" : "keep their own numbers"}, ${range}${then}`;
  });
};

const place = (check: AvalonEngineTransferCheck, row: number) => {
  const line = check.preview.find((one) => one.row === row)?.line;
  return line === undefined || line === row ? `row ${row}` : `row ${row} (line ${line})`;
};
const rowsSaid = (check: AvalonEngineTransferCheck, rows: ReadonlyArray<number>) =>
  capital(
    andMore(
      rows.map((row) => place(check, row)),
      ROWS_SAID,
    ),
  );

/** Everything that keeps these rows out, each with its row and what settles it. */
export const importProblems = (check: AvalonEngineTransferCheck): ReadonlyArray<string> => {
  const { asks } = check;
  const labelOf = (name: string) => check.fields.find((one) => one.name === name)?.label ?? name;
  return [
    ...(asks.fields ?? []).map(
      (field) =>
        `Every row needs ${field} (${labelOf(field)}) and none has it: add that column, or one value for all in same.`,
    ),
    ...(asks.dateFormat === true
      ? [
          `Days such as ${listed((asks.dateExamples ?? []).slice(0, 3))} can be read two ways: say which with dates.`,
        ]
      : []),
    ...(asks.decimalMark === true && check.mapping.decimalMark === undefined
      ? ["Amounts such as 1.234 can be read two ways: say which with decimal."]
      : []),
    ...[
      ...Map.groupBy(check.problems, ({ field, say }) => `${field ?? ""}\0${say}`).values(),
    ].flatMap((alike) => {
      const { field, say } = alike[0]!;
      const rows = alike.flatMap((one) =>
        one.rows.map((row) =>
          alike.length > VALUES_SAID || one.value === ""
            ? String(row)
            : `${row} ("${cutText(one.value, 40)}")`,
        ),
      );
      if (alike.length > ALIKE)
        return [`Rows ${listed(rows)}${field === undefined ? "" : `, ${field}`}: ${say}`];
      return alike.map((one) => {
        const about =
          field === undefined
            ? ""
            : `, ${field}${one.value === "" ? "" : ` "${cutText(one.value, 80)}"`}`;
        return `${rowsSaid(check, one.rows)}${about}: ${say}${one.fits?.length ? ` Fits: ${one.fits.slice(0, 6).join(", ")}.` : ""}`;
      });
    }),
    ...asks.links.map(
      (one) =>
        `${rowsSaid(check, [one.row])}, ${one.field} "${one.typed}": which one? ${one.candidates
          .slice(0, 6)
          .map(({ id, title }) => `${id} (${title})`)
          .join(", ")}. Put its id in fix.`,
    ),
    ...asks.lookAlikes.map((one) => {
      const here = one.existing.map(({ id, title }) => `${id} (${title})`).join(", ");
      return `${rowsSaid(check, [one.row])}, ${one.incoming}: ${one.reason}${here === "" ? "" : ` Already here: ${here}.`} ${one.uniqueBlock ? "Leave it out with skip, or fix it." : "Leave it out with skip, or add it too with keep."}`;
    }),
    ...(check.moreProblems > 0 ? [`${check.moreProblems} more problems.`] : []),
    ...(asks.moreLinks > 0 ? [`${asks.moreLinks} more names to choose.`] : []),
    ...(asks.lookAlikeRows.length > asks.lookAlikes.length
      ? [`${asks.lookAlikeRows.length - asks.lookAlikes.length} more look like ones already here.`]
      : []),
  ];
};
