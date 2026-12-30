import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readIsolated } from "../../work/statements/statementReader.ts";
import { fold } from "../../work/nameMatch.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor, takesRows } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import { inTurns } from "../turns.ts";
import { bankCsv, takesStatement, statementCsv } from "../feeds/statementTable.ts";
import { cellFits } from "./cellFits.ts";
import { FIRM, TITLE_WORDS, transferFields } from "./columns.ts";
import { readingCsv } from "./csvFile.ts";
import { loadNames, nameFinder } from "./matching.ts";
import { choiceIn } from "./readCell.ts";
import { fieldOf, guessTargets, sidesOf, splitTarget } from "./sides.ts";
import { tableOf, type Csv } from "./table.ts";

/** How well a sheet's columns and what is in them suit each kind of record. */

type Place = { readonly space: string; readonly kind: string };
export type Tab = { readonly name: string; readonly rows: ReadonlyArray<ReadonlyArray<string>> };
type Sheet = { readonly names: ReadonlyArray<string>; readonly table: Csv };

const LOOKED_AT = 40;
/** Most of a column has to be this field's, or it only shares its name. */
const FITS = 0.8;
const LEAST = 0.4;
const isAvalonError = Schema.is(AvalonChatError);

const tableIn = (rows: ReadonlyArray<ReadonlyArray<string>>) => {
  const table = tableOf(rows.map((cells, index) => ({ line: index + 1, cells })));
  return table === undefined || table.rows.length === 0 ? undefined : table;
};
/** 1, 2, 3 down the side says nothing of what the rows are. */
const countsRows = (cells: ReadonlyArray<string>) =>
  cells.length > 1 && cells.every((cell, index) => Number(cell) === Number(cells[0]) + index);

const fitter = Effect.fn("SpaceTransfer.fitter")(function* (asker: SpaceAsker) {
  const company = yield* asker.store.company(asker.org);
  const { c } = company;
  const rights = rightsOf(c, asker.who);
  const { fitsIn } = yield* cellFits(asker, c, asker.home ?? AVALON_NO_CURRENCY);
  const known = new Map<string, ReturnType<typeof nameFinder>>();
  const places = outlinesFor(company).flatMap((outline) =>
    outline.kinds.flatMap((kind) =>
      rights.opens(kind) &&
      rights.may(kind, "add") &&
      takesRows(outline, kind) &&
      isPausedFor(company, asker.who, kind) === undefined
        ? [{ space: outline.space, kind, kinds: outline.kinds }]
        : [],
    ),
  );

  /** From nothing to about one and a half: the share of its columns that go somewhere they suit. */
  const score = Effect.fnUntraced(function* (at: (typeof places)[number], sheet: Sheet) {
    const { headers } = sheet.table;
    const rows = sheet.table.rows.slice(0, LOOKED_AT);
    const fields = transferFields(c, rights, at.kind, true);
    const sides = sidesOf(c, rights, at.kinds, at.kind);
    const all = [...fields, ...sides.flatMap((side) => side.fields)];
    const columns = guessTargets(headers, rows, { kind: at.kind, fields }, sides, c, fitsIn);
    const { title } = c.kinds[at.kind]!.d;
    const words = kindWords(at.kind, c.kinds[at.kind]!.d as { words?: unknown });
    const own = [fold(words.one), fold(words.many)];
    const says = (text: string) => own.some((word) => ` ${fold(text)} `.includes(` ${word} `));
    let matched = 0;
    let points = 0;
    let held = 0;
    for (const { header, index, target } of columns) {
      const cells = rows.flatMap((row) => row.cells[index]?.trim() || []);
      if (cells.length === 0 || (target === "skip" && countsRows(cells))) continue;
      held += 1;
      const field = all.find((one) => one.name === target);
      if (field === undefined) continue;
      matched += 1;
      const { side, field: name } = splitTarget(target);
      let suits: (cell: string) => boolean;
      if (field.kind === "link" || field.kind === "links") {
        const to = field.linkKind;
        if (to !== undefined && !known.has(to))
          known.set(to, nameFinder(yield* loadNames(asker, c, to), { left: 0, missed: false }));
        suits = (cell) => known.get(to ?? "")?.match(cell)._tag === "found";
      } else if (field.kind === "stage" || field.kind === "choice")
        suits = (cell) => choiceIn(field, cell, header) !== undefined;
      else if (fieldOf(c, at.kind, target) === undefined) suits = () => true;
      else suits = (cell) => fitsIn(side ?? at.kind)({ ...field, name }, cell, header);
      // Any words could be a name, so its column has to say that is what it holds.
      const called =
        target !== title ||
        says(header) ||
        FIRM.includes(fold(header)) ||
        [...TITLE_WORDS, fold(field.label)].includes(fold(header));
      points += called && cells.filter(suits).length >= cells.length * FITS ? 1 : 0.25;
    }
    if (matched === 0 || held === 0) return 0;
    const lacks = fields.filter(
      (field) =>
        field.need && !field.hasStart && !columns.some((column) => column.target === field.name),
    );
    return (
      // Two columns that fit say less than six of eight.
      (points / held) * (points / (points + 1)) -
      0.1 * lacks.length +
      (columns.some((column) => column.target === title && says(column.header)) ? 0.1 : 0) +
      (sheet.names.some(says) ? 0.25 : 0)
    );
  });
  return {
    places,
    score,
    statements: () =>
      places.filter((at) => takesStatement(transferFields(c, rights, at.kind, true))),
  };
});

/** The sheet of a workbook whose columns suit this kind best, or the first that is a table at all. */
export const bestTab = Effect.fn("SpaceTransfer.bestTab")(function* (
  asker: SpaceAsker,
  into: Place,
  tabs: ReadonlyArray<Tab>,
) {
  const { places, score } = yield* fitter(asker);
  const at = places.find((one) => one.space === into.space && one.kind === into.kind);
  let best: { readonly name: string; readonly score: number } | undefined;
  for (const { name, rows } of tabs) {
    const table = tableIn(rows);
    if (table === undefined) continue;
    const suits = at === undefined ? 0 : yield* score(at, { names: [name], table });
    if (best === undefined || suits > best.score) best = { name, score: suits };
  }
  if (best !== undefined && best.score > 0) return best.name;
  return tabs.find(({ rows }) => (tableIn(rows)?.headers.length ?? 0) > 1)?.name ?? best?.name;
});

const sheetsIn = Effect.fn("SpaceTransfer.sheetsIn")(function* (
  asker: SpaceAsker,
  file: { readonly name: string; readonly bytes: Uint8Array },
) {
  const title = file.name.replace(/\.[^.]*$/, "");
  const one = Effect.fnUntraced(function* (bytes: Uint8Array) {
    const csv = yield* inTurns(readingCsv(bytes));
    return isAvalonError(csv) ? [] : [{ names: [title], table: csv }];
  });
  if (!/\.(?:pdf|xlsx?)$/iu.test(file.name)) return yield* one(file.bytes);
  const read = yield* readIsolated(file.bytes, asker.home ?? AVALON_NO_CURRENCY);
  if (read._tag === "read")
    return yield* one(new TextEncoder().encode(statementCsv(read.statement)));
  if (read._tag !== "sheet") return [];
  return read.tabs.flatMap(({ name, rows }): ReadonlyArray<Sheet> => {
    const table = tableIn(rows);
    return table === undefined ? [] : [{ names: [title, name], table }];
  });
});

/** The one or two kinds a file's rows most likely are; none where nothing stands out. */
export const bestPlaces = Effect.fn("SpaceTransfer.bestPlaces")(function* (
  asker: SpaceAsker,
  file: { readonly name: string; readonly bytes: Uint8Array },
) {
  const { places, score, statements: candidates } = yield* fitter(asker);
  const statements = /\.csv$/i.test(file.name) ? candidates() : [];
  if (
    statements.length &&
    statements.length <= 2 &&
    (yield* bankCsv(file.bytes, asker.home ?? AVALON_NO_CURRENCY))
  )
    return statements.map(({ space, kind }) => ({ space, kind }));
  const sheets = yield* sheetsIn(asker, file);
  if (sheets.length === 0) return [];
  const scored: Array<Place & { readonly score: number }> = [];
  for (const at of places) {
    let most = 0;
    for (const sheet of sheets) most = Math.max(most, yield* score(at, sheet));
    if (most >= LEAST) scored.push({ space: at.space, kind: at.kind, score: most });
    yield* Effect.yieldNow;
  }
  scored.sort((a, b) => b.score - a.score);
  const [top] = scored;
  if (top === undefined || scored.filter((one) => top.score - one.score < 0.05).length > 2)
    return [];
  return scored
    .slice(0, 2)
    .flatMap(({ space, kind, score: its }) => (its >= top.score * 0.8 ? [{ space, kind }] : []));
});
