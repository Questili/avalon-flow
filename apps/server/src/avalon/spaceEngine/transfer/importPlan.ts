import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import {
  AVALON_ENGINE_TRANSFER_MAX_ROWS,
  type AvalonEngineTransferCheck,
  type AvalonEngineTransferCheckInput,
  type AvalonEngineTransferField,
  type AvalonEngineTransferLinkAsk,
  type AvalonEngineTransferLookAlike,
  type AvalonEngineTransferMapping,
  type AvalonEngineTransferNewLinks,
  type AvalonEngineTransferPreviewRow,
  type AvalonEngineTransferRowProblem,
  type AvalonEngineTransferSource,
} from "@t3tools/contracts/avalonEngineTransfer";
import type { AvalonImportUpload } from "@t3tools/contracts/avalonImport";
import { localeOf } from "@t3tools/contracts/avalonRegion";
import { AVALON_TEXT_LOCALE, avalonDayName } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { sha256Hex } from "../../shortHash.ts";
import { cutText } from "../../text.ts";
import { bankCsv, takesStatement } from "../feeds/statementTable.ts";
import { readingCsv } from "./csvFile.ts";
import { heldImportFile, holdImportFile } from "../../work/importUploads.ts";
import { isCurrency } from "../../work/money.ts";
import { fold } from "../../work/nameMatch.ts";
import type { CKind } from "../lang.ts";
import { alikeText, compared, cx, empty, givers, NUMBER_USED, run, type Rec } from "../engine.ts";
import { numberFields } from "../serials.ts";
import { governingSpaces, outlinesFor } from "../service/compose.ts";
import { countsOnceOut, goesOutAt, isHappened } from "../service/happened.ts";
import { isPausedFor } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { ownTitle } from "../service/shapes.ts";
import { inTurns } from "../turns.ts";
import { kindWords, labelOf } from "../service/words.ts";
import { cellFits } from "./cellFits.ts";
import { transferFields } from "./columns.ts";
import { detectDateFormats, lacksYear, parseMoneyValue } from "./csv.ts";
import { groupRows, numbersRecord, type GroupRow } from "./groups.ts";
import type { Csv } from "./table.ts";
import { commandsFor, judgeRows, type Planned, type PlannedLink } from "./judge.ts";
import {
  currenciesAlong,
  loadNames,
  loadSame,
  nameFinder,
  numbersHere,
  type Effort,
  type Named,
} from "./matching.ts";
import { choiceIn, choicesOf, readCell, splitMany, type Unfit } from "./readCell.ts";
import { gathered, linkableBy, type Linkable } from "./newLinks.ts";
import { guessLinks } from "./guessLinks.ts";
import { fieldOf, guessTargets, inSide, sidesOf, splitTarget, type Side } from "./sides.ts";
import { wayTo } from "./ways.ts";

/** How many of each are listed at once. The check says how many more there are. */
const SHOWN = 200;
type Problem = AvalonEngineTransferRowProblem & { readonly rows: Array<number> };
const PREVIEWED = 25;
const PREVIEW_FIELDS = 12;
const CANDIDATES = 50;
/** About a second of comparing names letter by letter. */
const COMPARED = 400_000;
/** Rows read before other work on this host gets a turn. */
const TURN = 200;

const NO_CURRENCY = { say: "Use a three-letter currency code, such as USD or EUR." };
/** Names listed of what a link would add. */
const NAMED = 20;

const isAvalonError = Schema.is(AvalonChatError);
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notFound = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const notAllowed = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

/** Cells that say there is nothing to say. */
const NOTHING = /^(?:[-\u2013\u2014.]+|#?n\/a)$/i;
const ROWS_NAMED = 5;
const rowsNamed = (rows: ReadonlyArray<number>) => {
  const shown = rows.slice(0, ROWS_NAMED).join(", ");
  const more = rows.length - ROWS_NAMED;
  return `${rows.length === 1 ? "Row" : "Rows"} ${shown}${more > 0 ? ` and ${more} more` : ""}`;
};

const keyOf = (values: ReadonlyArray<unknown>) => JSON.stringify(values);

const numbersOf = (text: string) =>
  fold(text)
    .match(/\p{N}+/gu)
    ?.join(" ") ?? "";

/** Rows already parted into columns, each a record: nothing in them is a title or a total. */
export type ImportRows = {
  readonly _tag: "rows";
  readonly bank?: boolean;
  readonly name?: string | undefined;
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
};
export type ImportInput = Omit<AvalonEngineTransferCheckInput, "source"> & {
  readonly source:
    | AvalonEngineTransferSource
    | ImportRows
    | { readonly _tag: "bytes"; readonly name: string; readonly bytes: Uint8Array };
};

const count = (rows: number) => rows.toLocaleString(AVALON_TEXT_LOCALE);
const tooMany = (rows: number) =>
  invalid(
    `This has ${count(rows)} rows. One import takes up to ${count(AVALON_ENGINE_TRANSFER_MAX_ROWS)}, so split it and import each part.`,
  );

const readSource = Effect.fn("SpaceTransfer.readSource")(function* (
  asker: SpaceAsker,
  { source, mapping }: ImportInput,
  fields: ReadonlyArray<AvalonEngineTransferField>,
) {
  if (source._tag === "rows") {
    if (source.rows.length > AVALON_ENGINE_TRANSFER_MAX_ROWS)
      return yield* tooMany(source.rows.length);
    const csv: Csv = {
      headers: source.headers,
      rows: source.rows.map((cells, at) => ({ cells, line: at + 1 })),
    };
    return { csv, fileName: source.name ?? FROM_CHAT, upload: undefined, notice: undefined };
  }
  let bytes: Uint8Array;
  let upload: AvalonImportUpload | undefined;
  if (source._tag === "bytes") bytes = source.bytes;
  else if (source._tag === "paste") bytes = new TextEncoder().encode(source.text);
  else if (source._tag === "file") bytes = Buffer.from(source.data, "base64");
  else {
    const held = yield* heldImportFile(asker.orgId, asker.person.personId, source.upload);
    if (held === "gone")
      return yield* invalid("That file expired on the server. Choose the file again.");
    if (held === "changed") return yield* invalid("The file changed. Choose it again.");
    bytes = held;
    upload = source.upload;
  }
  const statement =
    source._tag !== "paste" && /\.csv$/i.test(source.name) && takesStatement(fields)
      ? yield* bankCsv(bytes, asker.home ?? AVALON_NO_CURRENCY, mapping?.columns.length)
      : undefined;
  const numeric =
    statement?.numberColumns ?? ("numberColumns" in source ? source.numberColumns : undefined);
  const csv = yield* inTurns(
    readingCsv(statement ? new TextEncoder().encode(statement.csv) : bytes, numeric),
  );
  if (isAvalonError(csv)) return yield* csv;
  if (csv.rows.length > AVALON_ENGINE_TRANSFER_MAX_ROWS) return yield* tooMany(csv.rows.length);
  if (source._tag === "file")
    upload = yield* holdImportFile(asker.orgId, asker.person.personId, bytes, sha256Hex(bytes));
  return { csv, fileName: source.name ?? PASTED, upload, notice: statement?.said };
});

const canCompare = (kind: CKind, name: string) =>
  name === "stage" || (kind.fields[name] !== undefined && kind.fields[name].ty.t !== "money");
/** A row's values with what its blanks start as, or undefined when that takes the engine to say. */
const startsKnown = (
  kind: CKind,
  values: Readonly<Record<string, unknown>>,
  reads: ReadonlyArray<{ readonly name: string }>,
): Rec["f"] | undefined => {
  const f = { ...values } as Rec["f"];
  for (const { name } of reads) {
    const start = kind.fields[name]?.start;
    if (start === undefined || name in f) continue;
    if (start.op !== "lit") return undefined;
    f[name] = start.v;
  }
  return f;
};

type Reading = {
  readonly row: number;
  readonly line: number;
  readonly cells: ReadonlyArray<string>;
  /** Its own record's values, and those beside it under "kind.field". */
  readonly values: Record<string, unknown>;
  /** The kinds it holds a record of beside its own. */
  readonly holds: ReadonlySet<string>;
  /** What takes each record it holds from its first step to the one it starts at, by its kind. */
  readonly moves: Map<string, ReadonlyArray<string>>;
  /** A problem or an open question keeps the row out until someone answers. */
  state: "ok" | "problem" | "ask" | "skipped";
};

export const planImport = Effect.fn("SpaceTransfer.plan")(function* (
  asker: SpaceAsker,
  input: ImportInput,
  /** Whether its records may bring the numbers they already had: only where a person imports them. */
  numbered = false,
) {
  const company = yield* asker.store.company(asker.org);
  const outline = outlinesFor(company).find((one) => one.space === input.space);
  if (outline === undefined || !outline.kinds.includes(input.kind)) return yield* notFound;
  const { c } = company;
  const rights = rightsOf(c, asker.who);
  if (!rights.opens(input.kind)) return yield* notFound;
  const paused = isPausedFor(company, asker.who, input.kind);
  if (paused !== undefined)
    return yield* invalid(
      `${paused} is paused, so nothing can be imported until an owner turns it back on.`,
    );
  const kind = c.kinds[input.kind]!;
  if (!rights.may(input.kind, "add")) return yield* notAllowed("You can't add records here.");
  const ownFields = transferFields(c, rights, input.kind, numbered);
  const sides = sidesOf(c, rights, outline.kinds, input.kind, numbered);
  const beside = [...ownFields, ...sides.flatMap((side) => side.fields)];
  /** The links that may add what they name, by the link. A kind beside it of the same name goes first. */
  const linkable = new Map(
    beside.flatMap((field) => {
      const one = linkableBy(company, c, asker.who, rights, field, input.kind);
      return one === undefined || c.kinds[field.name] !== undefined ? [] : [[one.field, one]];
    }),
  );
  const adding = [...linkable.values()].filter((one) => input.mapping?.adds?.includes(one.field));
  const allFields = [...beside, ...adding.flatMap((one) => one.fields)];
  const defOf = (name: string) => fieldOf(c, input.kind, name);
  const fieldByName = new Map(allFields.map((one) => [one.name as string, one]));
  if (
    Object.values(kind.fields).some(
      (one) => one.d.need === true && one.start === undefined && !fieldByName.has(one.name),
    )
  )
    return yield* notAllowed("Your role can't fill every required field here.");

  const { csv, fileName, upload, notice } = yield* readSource(asker, input, ownFields);
  const kindLabel = kindWords(input.kind, kind.d as { words?: unknown }).many;
  const home = asker.home ?? AVALON_NO_CURRENCY;
  const { country, zone, team, people, fitsIn } = yield* cellFits(asker, c, home);
  const peopleNames = new Map(team.map((one) => [one.id, one.name]));
  const names = new Map<string, ReadonlyArray<Named>>();
  const namesOf = Effect.fnUntraced(function* (name: string) {
    let had = names.get(name);
    if (!had) names.set(name, (had = yield* loadNames(asker, c, name)));
    return had;
  });
  const guess = guessTargets(
    csv.headers,
    csv.rows,
    { kind: input.kind, fields: ownFields },
    sides,
    c,
    fitsIn,
  );
  const guessed = input.mapping ? guess : yield* guessLinks(guess, csv.rows, ownFields, namesOf);
  const targets = csv.headers.map((_, index) => {
    const chosen =
      input.mapping?.columns[index] ?? (input.mapping ? "skip" : guessed[index]!.target);
    return fieldByName.has(chosen) ? chosen : "skip";
  });
  const { decimalMark, dateFormat: givenDates, same } = input.mapping ?? {};
  let asked = input.mapping?.currency;
  const columnsFor = new Map<string, Array<number>>();
  for (const [index, target] of targets.entries())
    columnsFor.set(target, [...(columnsFor.get(target) ?? []), index]);
  const mapped = (name: string) => name !== "skip" && columnsFor.has(name);
  const headerOf = (name: string) => csv.headers[columnsFor.get(name)?.[0] ?? -1] ?? "";
  const edits = input.edits ?? {};
  const MANY = ["texts", "people", "links"];
  /** What a row says of a field: a person's own answer, else its columns. */
  const saidIn = (one: GroupRow, name: string) => {
    const edited = edits[String(one.row)]?.[name];
    if (edited !== undefined) return edited.trim();
    const held = (columnsFor.get(name) ?? [])
      .map((index) => (one.cells[index] ?? "").trim())
      .filter((cell) => cell !== "" && !NOTHING.test(cell));
    return MANY.includes(fieldByName.get(name)?.kind ?? "") ? held.join("; ") : (held[0] ?? "");
  };
  const usedSides = sides.filter((side) =>
    side.fields.some(
      ({ name }) => mapped(name) || Object.values(edits).some((row) => row[name]?.trim()),
    ),
  );
  const fields = [...ownFields, ...usedSides.flatMap((side) => side.fields)];
  const isOwn = (name: string) => splitTarget(name).side === undefined;

  /** Each kind a row can hold a record of, with the numbers its records may bring. */
  const holding = [undefined, ...usedSides].map((side) => {
    const of = side === undefined ? kind : c.kinds[side.kind]!;
    const at = (name: string) => (side === undefined ? name : inSide(side.kind, name));
    return {
      side: side?.kind,
      kind: of,
      at,
      fields: side?.fields ?? ownFields,
      way: (to: string | undefined, giving: ReadonlyArray<string>) =>
        wayTo(
          of,
          (move) => rights.may(of.name, move),
          to,
          giving,
          (name) => fieldByName.has(at(name)),
        ),
      numbers: numberFields(of).flatMap(({ name, d }) =>
        fieldByName.has(at(name)) ? [{ name: at(name), field: name, d }] : [],
      ),
    };
  });
  type Holding = (typeof holding)[number];
  const holdingOf = (name: string) =>
    holding.find((one) => one.side === splitTarget(name).side) ?? holding[0]!;
  const numbers = holding.flatMap((one) => one.numbers);
  const isNumber = (name: string) => numbers.some((one) => one.name === name);
  /** What a number can't be without: the fields asked for, or needed, where it is given. */
  const neededWith = new Map<string, Array<string>>();
  for (const one of holding)
    for (const { name, d } of one.numbers) {
      const move = d.at === undefined ? undefined : one.kind.d.moves?.[d.at];
      if (move === undefined) continue;
      const filledIn = (one.kind.sets[d.at!] ?? []).map((set) => set.name);
      for (const field of one.fields) {
        const bare = one.side === undefined ? field.name : splitTarget(field.name).field;
        if (
          !field.hasStart &&
          !filledIn.includes(bare) &&
          (move.asks?.includes(bare) || one.kind.fields[bare]?.d.need_at?.includes(move.to))
        )
          neededWith.set(field.name, [...(neededWith.get(field.name) ?? []), name]);
      }
    }

  // A record said over several rows, with something beside it on each, is one record.
  const [numberColumn] = holding[0]!.numbers.filter(({ name }) => mapped(name));
  const [nameField] = kind.title.filter((name) => kind.fields[name]?.d.type !== "serial");
  const nameIn = (one: GroupRow) =>
    kind.title.flatMap((name) => saidIn(one, name) || []).join(" · ");
  const keyColumn = csv.headers.findIndex(
    (header, index) =>
      numberColumn === undefined &&
      targets[index] === "skip" &&
      numbersRecord(header, kindWords(input.kind, kind.d as { words?: unknown })),
  );
  const rows = csv.rows.map(({ cells, line, parted }, at) => ({
    row: at + 1,
    line,
    // An amount put back together takes its last figures out of the column beside it.
    cells: (parted ?? [])
      .filter(({ from, whole }) => edits[String(at + 1)]?.[targets[from]!]?.trim() === whole)
      .reduce<ReadonlyArray<string>>(
        (kept, { from, to }) => kept.map((cell, i) => (i > from && i <= to ? "" : cell)),
        cells,
      ),
  }));
  const holdsOf = (one: GroupRow) =>
    new Set(
      usedSides.flatMap((side) =>
        side.fields.some(({ name }) => saidIn(one, name) !== "") ? [side.kind] : [],
      ),
    );
  const named = nameField !== undefined && mapped(nameField);
  const { headOf, clashes, skipped } =
    usedSides.length === 0 || (keyColumn < 0 && numberColumn === undefined && !named)
      ? { headOf: new Map<number, number>(), clashes: [], skipped: new Set(input.skipRows) }
      : groupRows(rows, {
          key: (one) =>
            numberColumn !== undefined
              ? saidIn(one, numberColumn.name)
              : keyColumn >= 0
                ? (one.cells[keyColumn] ?? "").trim()
                : nameIn(one),
          text: saidIn,
          fields: ownFields.flatMap(({ name }) => (mapped(name) ? [name] : [])),
          hasBeside: (one) => holdsOf(one).size > 0,
          skip: new Set(input.skipRows),
          keep: new Set(input.keepBoth),
          join: new Set(input.joinRows),
        });
  const readings = rows.map((one): Reading => ({
    ...one,
    values: {},
    moves: new Map(),
    holds: holdsOf(one),
    state: skipped.has(one.row) ? "skipped" : "ok",
  }));
  const headFor = (at: Reading) => readings[(headOf.get(at.row) ?? at.row) - 1]!;
  const members = Map.groupBy(
    readings.filter((one) => one.state !== "skipped"),
    (one) => headFor(one).row,
  );
  const sourceRow = (at: Reading, name: string) => {
    if (!isOwn(name)) return at;
    const head = headFor(at);
    if (edits[String(head.row)]?.[name] !== undefined) return head;
    return members.get(head.row)?.find((one) => saidIn(one, name) !== "") ?? head;
  };
  const textOf = (at: Reading, name: string): string => {
    if (!isOwn(name)) {
      const text = saidIn(at, name) || same?.[name]?.trim() || "";
      const side = splitTarget(name);
      // Its own name is the one thing taken from the record it stands beside.
      return text === "" && borrowed.has(name) && at.holds.has(side.side!)
        ? textOf(at, nameField!)
        : text;
    }
    const row = sourceRow(at, name);
    const text = saidIn(row, name);
    return edits[String(row.row)]?.[name] !== undefined ? text : text || same?.[name]?.trim() || "";
  };
  const borrowed = new Set(
    nameField !== undefined && (mapped(nameField) || same?.[nameField]?.trim())
      ? usedSides.flatMap((side) =>
          side.title === undefined ? [] : [inSide(side.kind, side.title)],
        )
      : [],
  );

  const problems = new Map<string, Problem>();
  const linked = new Map<string, string>();
  const linkAsks: Array<AvalonEngineTransferLinkAsk> = [];
  const lookAlikes: Array<AvalonEngineTransferLookAlike> = [];
  const refuse = (
    at: Reading,
    field: string | undefined,
    value: string,
    unfit: Unfit,
    alone = value === "",
  ) => {
    at.state = "problem";
    const known = field === undefined ? undefined : fieldByName.get(field);
    const def = field === undefined ? undefined : defOf(field);
    // The same wrong words are put right once. A blank, or what a rule refuses, is each row's own.
    const key = keyOf([field, value, unfit.say, alone ? at.row : 0]);
    const had = problems.get(key);
    if (had !== undefined) {
      had.rows.push(at.row);
      return;
    }
    // In a cell of several, only the one that doesn't fit is replaced.
    const wrong = unfit.value ?? value;
    const fits = (unfit.fits ?? []).map((one) => value.replace(wrong, () => one));
    problems.set(key, {
      row: at.row,
      rows: [at.row],
      line: at.line,
      ...(known === undefined ? {} : { field: known.name }),
      ...(field === undefined
        ? {}
        : { fieldLabel: known?.label ?? labelOf(field, def?.d as { words?: unknown }) }),
      value,
      say: unfit.say,
      ...(fits.length === 0 ? {} : { fits }),
    });
  };

  for (const clash of clashes) {
    const at = readings[clash.row - 1]!;
    at.state = "ask";
    const label = clash.field === undefined ? "" : fieldByName.get(clash.field)!.label;
    lookAlikes.push({
      row: at.row,
      line: at.line,
      reason:
        clash.field === undefined
          ? `Row ${clash.head} says exactly the same.`
          : `Row ${clash.head} looks like the same one, but ${label} is "${clash.there}" there and "${clash.here}" here.`,
      incoming: nameIn(at) || `Row ${at.row}`,
      existing: [],
      uniqueBlock: false,
      ...(clash.field === undefined ? {} : { joins: clash.head }),
    });
  }
  const reading = readings.filter((one) => one.state === "ok");
  /** The rows a field is read on: a record's first, or each that holds one beside it. */
  const rowsFor = (name: string) => {
    const { side } = splitTarget(name);
    return reading.filter((at) => (side === undefined ? headFor(at) === at : at.holds.has(side)));
  };
  /** Asked for once, before any row is. */
  const settledByRow = new Set(
    [...Object.values(edits), ...Object.values(input.links ?? {})].flatMap((row) =>
      Object.keys(row),
    ),
  );
  const isSaid = (name: string) => mapped(name) || settledByRow.has(name);
  const nowhere = new Set(
    fields.flatMap(({ name, need, hasStart }) =>
      ((need && !hasStart) || neededWith.get(name)?.some(isSaid)) &&
      !mapped(name) &&
      !borrowed.has(name) &&
      !settledByRow.has(name) &&
      !same?.[name]?.trim()
        ? [name]
        : [],
    ),
  );
  /** The moves that give the numbers this row brings a record of it. */
  const givingOf = (at: Reading, of: Holding) =>
    of.numbers.flatMap(({ name, d }) =>
      d.at !== undefined && textOf(at, name) !== "" ? [d.at] : [],
    );
  const needs = (at: Reading, { name, need, hasStart }: AvalonEngineTransferField) =>
    (need && !hasStart) || neededWith.get(name)?.some((number) => textOf(at, number) !== "");
  /** This field's words on each row that has any. A blank one that is needed is a problem. */
  const filled = function* (field: AvalonEngineTransferField) {
    for (const at of rowsFor(field.name)) {
      const raw = textOf(at, field.name);
      if (raw !== "") yield [at, raw] as const;
      else if (!needs(at, field)) continue;
      else if (nowhere.has(field.name)) {
        if (at.state === "ok") at.state = "ask";
      } else refuse(at, field.name, "", { say: `Fill in ${field.label.toLowerCase()} first.` });
    }
  };

  const effort: Effort = { left: COMPARED, missed: false };
  const finders = new Map<string, ReturnType<typeof nameFinder<Named>>>();
  const finderOf = Effect.fnUntraced(function* (name: string) {
    let finder = finders.get(name);
    if (!finder) {
      finder = nameFinder(yield* namesOf(name), effort);
      finders.set(name, finder);
    }
    return finder;
  });
  let turns = 0;
  let spent = effort.left;
  const turn = Effect.suspend(() => {
    // Looking one name up among a hundred thousand is as much as many rows.
    const looked = spent !== effort.left;
    spent = effort.left;
    return (turns += 1) % TURN === 0 || looked ? Effect.yieldNow : Effect.void;
  });

  // Links come first: an amount can take its currency from the record its row links to.
  let moreLinks = 0;
  /** Names read as another's, for whoever checks to see. */
  const readAs = new Map<string, string>();
  /** The records that links add, by their name in what is sent, and the rows that name each. */
  const newLinks = new Map<
    string,
    PlannedLink & {
      readonly name: string;
      readonly of: Linkable;
      readonly rows: Array<Reading>;
      readonly values: Record<string, unknown>;
    }
  >();
  const madeAs = new Map<string, string>();
  const offered: Array<AvalonEngineTransferNewLinks> = [];
  for (const field of fields) {
    if (field.kind !== "link" && field.kind !== "links") continue;
    const to = field.linkKind;
    const finder = to === undefined ? undefined : yield* finderOf(to);
    const from = linkable.get(field.name);
    const adds = from !== undefined && adding.includes(from) ? from : undefined;
    const partsOf = (raw: string) => (field.kind === "links" ? splitMany(raw) : [raw]);
    const missing: Array<string> = [];
    for (const at of from === undefined ? [] : rowsFor(field.name)) {
      yield* turn;
      for (const typed of partsOf(textOf(at, field.name)))
        if (typed !== "" && finder?.match(typed)._tag === "none") missing.push(typed);
    }
    const newAs = yield* inTurns(gathered(missing, effort));
    if (from !== undefined && newAs.size > 0) {
      const all = [...new Set(newAs.values())];
      offered.push({
        field: from.field,
        label: from.many,
        count: all.length,
        names: all.slice(0, NAMED),
        adding: adds !== undefined,
      });
    }
    /** The record a name that isn't here adds, one for every row and every link that says it. */
    const added = (typed: string, at: Reading) => {
      const name = newAs.get(typed);
      if (adds === undefined || name === undefined) return undefined;
      if (fold(name) !== fold(typed)) readAs.set(typed, name);
      const key = keyOf([adds.kind, name]);
      const had = newLinks.get(madeAs.get(key) ?? "");
      had?.rows.push(at);
      if (had !== undefined) return `$${had.as}`;
      const as = `n${newLinks.size + 1}`;
      madeAs.set(key, `$${as}`);
      newLinks.set(`$${as}`, {
        as,
        kind: adds.kind,
        field: adds.field,
        name,
        of: adds,
        rows: [at],
        values: { [adds.title]: name },
      });
      return `$${as}`;
    };
    /** Whether this is all of a name, or a part that is the record's own: its number, not its client. */
    const isCalled = (name: string, typed: string) => {
      const held = to === undefined ? undefined : c.kinds[to]!;
      const titles = held?.title ?? [];
      const parts = name.split(" · ");
      const own = parts.filter(
        (_, at) =>
          parts.length === titles.length &&
          !["link", "links", "person", "people"].includes(
            held?.fields[titles[at]!]?.ty.t ?? "text",
          ),
      );
      return [name, ...own].some((said) => fold(said) === fold(typed));
    };
    const one =
      to === undefined
        ? "record"
        : kindWords(to, c.kinds[to]!.d as { words?: unknown }).one.toLowerCase();
    for (const [at, raw] of filled(field)) {
      yield* turn;
      const chosen = input.links?.[String(at.row)]?.[field.name];
      if (field.kind === "link" && chosen !== undefined && finder?.id(chosen)) {
        linked.set(chosen, finder.id(chosen)!.name);
        at.values[field.name] = chosen;
        continue;
      }
      const ids: Array<string> = [];
      let whole = true;
      for (const typed of partsOf(raw)) {
        const match = finder?.match(typed) ?? { _tag: "none" as const, nearest: [] };
        if (match._tag === "found") {
          const { id, name } = match.item;
          ids.push(id);
          linked.set(id, name);
          if (!isCalled(name, typed) && id !== typed) readAs.set(typed, name);
          continue;
        }
        const made = match._tag === "none" ? added(typed, at) : undefined;
        if (made !== undefined) {
          ids.push(made);
          linked.set(made, newLinks.get(made)!.name);
          continue;
        }
        whole = false;
        if (match._tag === "ambiguous" && field.kind === "link") {
          if (at.state === "ok") at.state = "ask";
          if (linkAsks.length === SHOWN) moreLinks += 1;
          else
            linkAsks.push({
              row: at.row,
              line: at.line,
              field: field.name,
              fieldLabel: field.label,
              typed,
              candidates: match.items
                .slice(0, CANDIDATES)
                .map((item) => ({ id: item.id, title: item.name })),
              moreCandidates: Math.max(0, match.items.length - CANDIDATES),
            });
        } else
          refuse(at, field.name, raw, {
            value: typed,
            say:
              match._tag === "ambiguous"
                ? `"${typed}" matches more than one ${one}.`
                : `No ${one} named "${typed}" was found.`,
            fits: (match._tag === "ambiguous" ? match.items.slice(0, 5) : match.nearest).map(
              (item) => item.name,
            ),
          });
      }
      if (whole) at.values[field.name] = field.kind === "links" ? [...new Set(ids)] : ids[0];
    }
  }

  /** Whose word an amount's currency is: its own record's, or the one it stands beside. */
  const currencyFrom = (name: string, cur: string) => {
    const side = usedSides.find((one) => one.kind === splitTarget(name).side);
    if (side === undefined) return { side, cur };
    const up = `@${side.link}`;
    return cur === up || cur.startsWith(`${up}.`)
      ? { side: undefined, cur: `@${cur.slice(up.length + 1)}` }
      : { side, cur };
  };
  // Where every amount says only "$" or "¥", the question comes with the usual one chosen.
  if (
    asked === undefined &&
    input.source._tag !== "rows" &&
    !fields.some((one) => one.kind === "currency" && isSaid(one.name))
  ) {
    const signs = new Set<string | undefined>();
    look: for (const { name } of fields) {
      const type = defOf(name)?.ty;
      if (type?.t !== "money" || currencyFrom(name, type.cur).cur !== "@" || !mapped(name))
        continue;
      if (/\([a-z]{3}\)\s*$/iu.test(headerOf(name))) signs.add(undefined);
      for (const at of rowsFor(name)) {
        yield* turn;
        const raw = textOf(at, name);
        if (raw === "") continue;
        const read = parseMoneyValue(raw, { fallbackCurrency: home, decimalMark, signed: true });
        signs.add(read.ok || read.ask !== "currency" ? undefined : /[$¥￥]/u.exec(raw)?.[0]);
        if (signs.has(undefined)) break look;
      }
    }
    const [sign] = signs;
    if (sign !== undefined && signs.size === 1) asked = sign === "$" ? "USD" : "JPY";
  }

  for (const { of, rows: naming, values, name: called } of newLinks.values()) {
    if (!of.fields.some((one) => one.kind === "currency")) continue;
    const name = inSide(of.field, "currency");
    let first: { row: number; raw: string } | undefined;
    for (const at of naming) {
      const raw = textOf(at, name).toUpperCase();
      if (!raw) continue;
      if (!isCurrency(raw)) refuse(at, name, raw, NO_CURRENCY);
      else if (!first) first = { row: at.row, raw };
      else if (raw !== first.raw)
        refuse(at, name, raw, {
          say: `Row ${first.row} says "${first.raw}" for ${called}.`,
          fits: [first.raw],
        });
    }
    values.currency = first?.raw ?? asked ?? home;
  }

  // Which currency each amount is kept in, wherever the definition says it comes from.
  const keptIn = new Map<string, (at: Reading) => string | undefined>();
  const holderOf = (side: Side | undefined, at: Reading) => (side ? at : headFor(at));
  const currencyName = (side: Side | undefined) =>
    side ? inSide(side.kind, "currency") : "currency";
  for (const field of fields) {
    const type = defOf(field.name)?.ty;
    if (type?.t !== "money") continue;
    const { cur, side } = currencyFrom(field.name, type.cur);
    const key = keyOf([side?.kind, cur]);
    if (keptIn.has(key)) continue;
    const [first, ...rest] = cur.slice(1).split(".");
    if (cur === "home") keptIn.set(key, () => home);
    else if (!cur.startsWith("@") || !first) continue;
    else {
      const name = side ? inSide(side.kind, first) : first;
      const link = defOf(name)?.ty;
      const ids = reading.flatMap((at) => {
        const id = at.values[name];
        return typeof id === "string" ? [id] : [];
      });
      const known =
        link?.t === "link"
          ? yield* currenciesAlong(asker.orgId, c, link.to, rest, [...new Set(ids)])
          : new Map<string, string>();
      if (rest.length === 0)
        for (const [as, one] of newLinks) known.set(as, String(one.values.currency ?? home));
      keptIn.set(key, (at) => known.get(String(holderOf(side, at).values[name])));
    }
  }
  // A receipt rule supplies a currency only for prices that name none.
  const receipt = input.source._tag === "rows" && input.source.bank === false;
  let assumed = false;
  let blockedCurrency = false;
  for (const own of fields.filter((one) => one.kind === "currency"))
    for (const at of rowsFor(own.name)) {
      const raw = textOf(at, own.name).toUpperCase();
      if (raw !== "" && !isCurrency(raw)) refuse(at, own.name, raw, NO_CURRENCY);
      else if (raw !== "" || (!receipt && asked !== undefined)) at.values[own.name] = raw || asked;
    }

  const isDay = (one: AvalonEngineTransferField) => one.kind === "date" || one.kind === "datetime";
  const dated = fields.filter((one) => isDay(one) && mapped(one.name));
  const days = [
    ...dated.flatMap((field) => rowsFor(field.name).map((at) => textOf(at, field.name))),
    ...adding.flatMap((of) =>
      of.fields
        .filter((one) => isDay(one) && mapped(one.name))
        .flatMap((field) => rowsFor(of.field).map((at) => textOf(at, field.name))),
    ),
  ].filter((one) => one !== "");
  const dates = detectDateFormats(days);
  const year = asker.today.slice(0, 4);
  const asksDates = givenDates === undefined && dates.formats.length > 1;
  let asksMark = decimalMark !== undefined;
  const typedColumns = csv.rows.some((row) => row.numeric !== undefined);

  const readHow = (field: AvalonEngineTransferField, at: Reading) => {
    const { name } = field;
    const row = typedColumns ? sourceRow(at, name) : undefined;
    const numeric =
      row &&
      edits[String(row.row)]?.[name] === undefined &&
      csv.rows[row.row - 1]?.numeric?.includes(columnsFor.get(name)?.[0] ?? -1);
    return {
      header: headerOf(field.name),
      bank: input.source._tag === "rows" && input.source.bank === true,
      people,
      currency: asked,
      home,
      country,
      decimalMark: numeric ? "." : decimalMark,
      dateFormat: givenDates ?? (dates.formats.length === 1 ? dates.formats[0] : undefined),
      year,
      zone,
    };
  };
  /** The whole amount its cell may be only the start of, unless the next column takes numbers too. */
  const partedFrom = (at: Reading, name: string) => {
    const { row } = sourceRow(at, name);
    if (edits[String(row)]?.[name] !== undefined) return undefined;
    return csv.rows[row - 1]!.parted?.find(({ from }) => {
      const beside = fieldByName.get(targets[from + 1] ?? "")?.kind ?? "";
      return targets[from] === name && !["money", "number"].includes(beside);
    })?.whole;
  };
  // What the rows that name a new record say of it: each thing once, and never two ways.
  for (const { of, rows: naming, values, name: called } of newLinks.values())
    for (const field of of.fields) {
      if (field.kind === "currency") continue;
      const { field: bare } = splitTarget(field.name);
      const def = c.kinds[of.kind]!.fields[bare]!;
      const [first, ...others] = naming.flatMap((at) => {
        const raw = textOf(at, field.name);
        return raw === "" ? [] : [{ at, raw }];
      });
      if (first === undefined) {
        if (field.need && !field.hasStart)
          refuse(naming[0]!, field.name, "", {
            say: `Fill in ${field.label.toLowerCase()} for ${called} first.`,
          });
        continue;
      }
      const other = others.find((one) => fold(one.raw) !== fold(first.raw));
      if (other !== undefined) {
        refuse(other.at, field.name, other.raw, {
          say: `Row ${first.at.row} says "${first.raw}" for ${called}.`,
          fits: [first.raw],
        });
        continue;
      }
      if (asksDates && isDay(field)) {
        for (const at of naming) if (at.state === "ok") at.state = "ask";
        continue;
      }
      const kept = typeof values.currency === "string" ? values.currency : home;
      const read = readCell(def, field, first.raw, { ...readHow(field, first.at), kept });
      if ("say" in read) {
        if (read.ask === "decimal") {
          asksMark = true;
          for (const at of naming) if (at.state === "ok") at.state = "ask";
        } else if (read.ask === "currency" && asked === undefined) {
          assumed = true;
          blockedCurrency = true;
          for (const at of naming) if (at.state === "ok") at.state = "ask";
        } else {
          if (read.ask === "currency") assumed = true;
          refuse(first.at, field.name, first.raw, read);
        }
      } else values[bare] = read.value;
    }

  for (const of of holding)
    for (const at of rowsFor(of.at("stage")))
      at.moves.set(of.kind.name, of.way(undefined, givingOf(at, of)) ?? []);
  for (const field of fields) {
    if (field.kind === "link" || field.kind === "links" || field.kind === "currency") continue;
    for (const [at, raw] of filled(field)) {
      yield* turn;
      if (field.kind === "stage") {
        const of = holdingOf(field.name);
        const giving = givingOf(at, of);
        const way = (to: string) => of.way(to, giving);
        const choices = (field.choices ?? []).filter((one) => way(one.id));
        const stage = choiceIn(field, raw, headerOf(field.name));
        const moves = stage && way(stage.id);
        if (moves !== undefined) at.moves.set(of.kind.name, moves);
        else
          refuse(at, field.name, raw, {
            ...choicesOf({ ...field, choices }),
            ...(stage === undefined
              ? {}
              : {
                  say:
                    giving.length > 0
                      ? `One with a number can't start in "${stage.label}".`
                      : `Only one with a number can start in "${stage.label}".`,
                }),
          });
        continue;
      }
      if (asksDates && isDay(field)) {
        if (at.state === "ok") at.state = "ask";
        continue;
      }
      const def = defOf(field.name)!;
      const whole = field.kind === "money" ? partedFrom(at, field.name) : undefined;
      if (whole !== undefined) {
        refuse(at, field.name, raw, {
          say: `This may be ${whole}, split at its comma. Choose the right amount.`,
          fits: [whole, raw],
        });
        continue;
      }
      const from =
        def.ty.t === "money" ? currencyFrom(field.name, def.ty.cur) : { side: undefined, cur: "" };
      const mine = from.cur === "@";
      const holder = holderOf(from.side, at);
      const currency = currencyName(from.side);
      const kept = keptIn.get(keyOf([from.side?.kind, from.cur]))?.(at);
      const said = holder.values[currency];
      const read = readCell(def, field, raw, {
        ...readHow(field, at),
        kept: mine && typeof said === "string" ? said : kept,
      });
      if ("say" in read) {
        if (read.ask === "decimal") {
          asksMark = true;
          if (at.state === "ok") at.state = "ask";
          continue;
        }
        if (read.ask === "currency" && mine && said === undefined && asked === undefined) {
          assumed = true;
          blockedCurrency = true;
          if (at.state === "ok") at.state = "ask";
          continue;
        }
        if (read.ask === "currency" && mine && said === undefined) assumed = true;
        refuse(at, field.name, raw, read);
        if (field.kind === "number" && /\d[.,]\d/.test(raw)) asksMark = true;
        continue;
      }
      at.values[field.name] = read.value;
      if (mine && said === undefined) {
        holder.values[currency] = (read.value as { readonly currency: string }).currency;
        if (read.inferredCurrency === true) assumed = true;
      } else if (mine && asked !== undefined && !mapped(currency)) assumed = true;
    }
  }

  // A number twice in the file, or on a record that shows it to them. One on any other is left for
  // the save to refuse, and then as a whole.
  for (const { name, field } of numbers) {
    const having = rowsFor(name).filter((at) => typeof at.values[name] === "string");
    const here = yield* numbersHere(
      asker,
      holdingOf(name).kind.name,
      field,
      having.map((at) => at.values[name] as string),
    );
    const first = new Map<string, number>();
    for (const at of having) {
      const alike = alikeText(at.values[name] as string);
      const before = first.get(alike);
      if (before === undefined) first.set(alike, at.row);
      if (before === undefined && !here.has(alike)) continue;
      const say = before === undefined ? NUMBER_USED : `Row ${before} has this number too.`;
      refuse(at, name, textOf(at, name), { say }, true);
    }
  }

  // What is here already, and what the file says twice. The engine has the last word on both.
  const endOf = (moves: ReadonlyArray<string>) =>
    (moves.length > 0 && kind.d.moves?.[moves.at(-1)!]?.to) || (kind.stages[0] ?? "");
  const keep = new Set(input.keepBoth);
  /** The records whose every row is settled so far. */
  const open = () =>
    reading.filter(
      (one) =>
        headFor(one) === one && members.get(one.row)!.every((member) => member.state === "ok"),
    );
  // Said the same whether the currency was taken for granted or answered, so the check still stands.
  const plainly = (values: ReadonlyArray<readonly [string, unknown]>) =>
    Object.fromEntries(
      values
        .filter(([name, value]) => name !== "currency" || value !== home)
        .toSorted(([a], [b]) => (a < b ? -1 : 1)),
    );
  const sideless = (values: Readonly<Record<string, unknown>>) =>
    plainly(Object.entries(values).filter(([name]) => isOwn(name) && !isNumber(name)));
  const askAbout = (
    at: Reading,
    reason: string,
    existing: ReadonlyArray<{ readonly id: string; readonly title: string }>,
    uniqueBlock: boolean,
  ) => {
    at.state = "ask";
    const title = ownTitle(kind, at.values);
    lookAlikes.push({
      row: at.row,
      line: at.line,
      reason,
      incoming: title || `Row ${at.row}`,
      existing: existing.slice(0, 5),
      uniqueBlock,
    });
  };
  const titled = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const titles = yield* asker.store.titles(asker.org, asker.who, ids);
    return (some: ReadonlyArray<string>) =>
      some.map((id) => ({ id, title: titles.get(id) || kindLabel }));
  });
  const blank = (value: unknown) => value === undefined || value === null || value === "";
  const notSame = new Map<number, ReadonlyArray<string>>();

  const { unique } = kind;
  // A condition on a record's own fields is worked out here; any other is left for the engine.
  if (unique?.reads.every((one) => one.steps.length === 0 && canCompare(kind, one.name))) {
    const { fields: by, say, where } = unique;
    const x = cx(c, empty(c, asker.today), asker.who.id);
    const counts = (stage: string, f: Rec["f"]) =>
      where === undefined ||
      run(x, where, {
        id: "",
        kind: kind.name,
        rev: 1,
        stage,
        cur: home,
        f,
        by: "",
        at: "",
        changed: "",
        since: "",
      }) === true;
    const rows = open().flatMap((at) => {
      const f = startsKnown(kind, at.values, unique.reads);
      return f === undefined ||
        by.some((one) => blank(f[one])) ||
        !counts(endOf(at.moves.get(kind.name) ?? []), f)
        ? []
        : [{ at, f }];
    });
    const sameAs = yield* loadSame(
      asker,
      kind,
      by,
      rows.map((one) => one.f),
    );
    const clashing = (f: Rec["f"]) =>
      sameAs(f).flatMap((one) => (counts(one.stage ?? "", one.cells as Rec["f"]) ? [one.id] : []));
    const named = yield* titled(rows.flatMap((one) => clashing(one.f)));
    const first = new Map<string, number>();
    for (const { at, f } of rows) {
      const here = clashing(f);
      const key = keyOf(by.map((one) => compared(kind, f, one)));
      const before = first.get(key);
      if (here.length > 0) askAbout(at, say, named(here), true);
      else if (before !== undefined)
        refuse(at, by[0], textOf(at, by[0]!), {
          say: `Row ${before} of this file is the same one. ${say}`,
        });
      else first.set(key, at.row);
    }
  }
  // With a `where`, or a blank that starts filled in, the engine compares the rows itself.
  if (kind.same !== undefined && !kind.same.where) {
    const by = kind.same.fields;
    const rows = open().filter(
      (at) => !by.some((one) => blank(at.values[one]) && kind.fields[one]?.start),
    );
    const sameAs = yield* loadSame(
      asker,
      kind,
      by,
      rows.map((at) => at.values),
    );
    const named = yield* titled(rows.flatMap((at) => sameAs(at.values).map((one) => one.id)));
    const first = new Map<string, number>();
    for (const at of rows) {
      const here = sameAs(at.values).map((one) => one.id);
      const key = keyOf(by.map((one) => at.values[one] ?? null));
      const before = first.get(key);
      if (before === undefined) first.set(key, at.row);
      if (keep.has(at.row)) notSame.set(at.row, here);
      else if (here.length > 0)
        askAbout(at, "Looks like a record already here.", named(here), false);
      else if (before !== undefined)
        askAbout(at, `Matches row ${before} in this same import.`, [], false);
    }
  }
  // Left to the engine, each row kept beside another costs a trial of the whole file.
  if (kind.same?.where && keep.size > 0) {
    const rows = open().filter((at) => keep.has(at.row));
    const sameAs = yield* loadSame(
      asker,
      kind,
      kind.same.fields,
      rows.map((at) => at.values),
    );
    for (const at of rows)
      notSame.set(
        at.row,
        sameAs(at.values).map((one) => one.id),
      );
  }
  const { title } = kind;
  if (
    title.length > 0 &&
    title.every((name) => mapped(name) && kind.fields[name]?.ty.t === "text" && !isNumber(name))
  ) {
    const finder = yield* finderOf(input.kind);
    for (const at of open()) {
      yield* turn;
      const words = ownTitle(kind, at.values);
      if (words === "" || keep.has(at.row)) continue;
      const match = finder.match(words);
      const near = (
        match._tag === "found" ? [match.item] : match._tag === "ambiguous" ? match.items : []
      ).filter((one) => numbersOf(one.name) === numbersOf(words));
      if (near.length === 0) continue;
      const same = near.some((one) => fold(one.name) === fold(words));
      askAbout(
        at,
        same ? "There is already one with this name." : "Looks close to an existing name.",
        near.map((one) => ({ id: one.id, title: one.name })),
        false,
      );
    }
  }

  const numbersIn = (at: Reading, of: Holding) =>
    Object.fromEntries(
      of.numbers.flatMap(({ name, field }) => {
        const number = at.values[name];
        return typeof number === "string" ? [[field, number]] : [];
      }),
    );
  const planOf = (at: Reading): Planned => {
    const rowsOf = members.get(at.row)!;
    const named = new Set(rowsOf.flatMap((one) => Object.values(one.values).flat()));
    return {
      row: at.row,
      line: at.line,
      values: sideless(at.values),
      numbers: numbersIn(at, holding[0]!),
      moves: at.moves.get(kind.name) ?? [],
      sides: rowsOf.flatMap((one) =>
        usedSides.flatMap((side) =>
          one.holds.has(side.kind)
            ? [
                {
                  row: one.row,
                  kind: side.kind,
                  link: side.link,
                  values: plainly(
                    side.fields.flatMap(({ name }) =>
                      name in one.values && !isNumber(name)
                        ? [[splitTarget(name).field, one.values[name]] as const]
                        : [],
                    ),
                  ),
                  numbers: numbersIn(one, holdingOf(inSide(side.kind, ""))),
                  moves: one.moves.get(side.kind) ?? [],
                  keep: keep.has(one.row),
                  notSameAs: [],
                },
              ]
            : [],
        ),
      ),
      links: [...named].flatMap((one) => newLinks.get(String(one)) ?? []),
      keep: keep.has(at.row),
      notSameAs: notSame.get(at.row) ?? [],
    };
  };
  const judged = yield* judgeRows(asker, input.kind, open().map(planOf));
  const known = yield* titled(judged.turned.flatMap((one) => ("ask" in one ? one.ask : [])));
  for (const one of judged.turned) {
    const at = readings[(one.side ?? one.row).row - 1]!;
    if ("ask" in one) askAbout(at, "Looks like a record already here.", known(one.ask), false);
    else {
      const { no } = one.no;
      const within = one.link && one.no.field ? inSide(one.link.field, one.no.field) : undefined;
      const field =
        one.link !== undefined
          ? within !== undefined && fieldByName.has(within)
            ? within
            : one.link.field
          : one.side && one.no.field
            ? inSide(one.side.kind, one.no.field)
            : one.no.field;
      refuse(at, field, field === undefined ? "" : textOf(at, field), { say: no }, true);
    }
  }
  const wrongs = [...problems.values()].toSorted((a, b) => a.row - b.row);
  lookAlikes.sort((a, b) => a.row - b.row);

  const oneWord = kindWords(input.kind, kind.d as { words?: unknown }).one.toLowerCase();
  /** Said for what their roles are, never for what is there. */
  const mayMissNumbers = holding.filter(
    (of) =>
      !asker.who.owner &&
      of.numbers.some(
        ({ name, field }) =>
          rowsFor(name).some((at) => typeof at.values[name] === "string") &&
          (of.kind.follows.length > 0 ||
            givers(c, asker.who, of.kind.name, field).every((one) => one.see)),
      ),
  );
  const joined = reading.filter((one) => headFor(one) !== one).map((one) => one.row);
  const unnamed = usedSides.filter(
    (side) =>
      side.title !== undefined &&
      borrowed.has(inSide(side.kind, side.title)) &&
      reading.some(
        (at) => at.holds.has(side.kind) && saidIn(at, inSide(side.kind, side.title!)) === "",
      ),
  );
  const notices = [
    ...(notice ? [notice] : []),
    ...(csv.above === undefined ? [] : [`${ABOVE_NAMES}: ${csv.above.join("; ").slice(0, 200)}`]),
    ...(csv.notes ?? []),
    ...(csv.left ?? [])
      .slice(0, ROWS_NAMED)
      .map(({ text, what }) => `Left out ${what}: ${cutText(text, 80)}`),
    ...((csv.left?.length ?? 0) > ROWS_NAMED
      ? [`Left out ${csv.left!.length - ROWS_NAMED} more lines like these.`]
      : []),
    ...(joined.length === 0
      ? []
      : [
          `${rowsNamed(joined)} ${joined.length === 1 ? "is" : "are"} about the same ${oneWord} as a row above, so ${joined.length === 1 ? "it is" : "they are"} joined to it.`,
        ]),
    ...unnamed.map((side) => `${side.many} with no name here take the name of their ${oneWord}.`),
    ...(days.some(lacksYear) ? [`Dates with no year are read as ${year}.`] : []),
    ...[...readAs].slice(0, ROWS_NAMED).map(([typed, name]) => `"${typed}" is read as ${name}.`),
    ...(readAs.size > ROWS_NAMED
      ? [`${readAs.size - ROWS_NAMED} more names are read as ones they come close to.`]
      : []),
    ...mayMissNumbers.map(
      (of) =>
        `If a number here is already on one of the ${kindWords(of.kind.name, of.kind.d as { words?: unknown }).many.toLowerCase()} you can't open, nothing is imported.`,
    ),
    ...(judged.done
      ? []
      : ["There may be more rows to look at. Settle these and they are checked again."]),
    ...(effort.missed
      ? [
          "There are too many names to compare them all, so only the same names were noticed, not close ones.",
        ]
      : []),
  ];
  const ahead = fields.flatMap((field) => {
    const { side, field: name } = splitTarget(field.name);
    const of = side === undefined ? kind : c.kinds[side];
    if (of === undefined) return [];
    /** Not one that comes in as a draft, or void. */
    const isOut = (at: Reading) => {
      const last = at.moves.get(of.name)?.at(-1);
      return last !== undefined && goesOutAt(of, last) === name;
    };
    const late = open().flatMap((at) => {
      if (!isHappened(of, name) && !isOut(at)) return [];
      const day = at.values[field.name];
      return typeof day === "string" && day.slice(0, 10) > asker.today ? [{ ...at, day }] : [];
    });
    const [first] = late;
    if (first === undefined) return [];
    const counts = isHappened(of, name) || countsOnceOut(c, of);
    return [
      {
        label: field.label,
        count: late.length,
        line: first.line,
        day: first.day.slice(0, 10),
        ...(counts ? { counts: true as const } : {}),
      },
    ];
  });
  const mapping: AvalonEngineTransferMapping = {
    columns: targets,
    ...(asked !== undefined
      ? { currency: asked }
      : assumed && !blockedCurrency
        ? { currency: home }
        : {}),
    ...(decimalMark === undefined ? {} : { decimalMark }),
    ...(givenDates === undefined ? {} : { dateFormat: givenDates }),
    ...(same === undefined ? {} : { same }),
    ...(adding.length === 0 ? {} : { adds: adding.map((one) => one.field) }),
  };
  const { commands, numbers: brought } = commandsFor(input.kind, judged.rows);
  const previewed = fields
    .filter((one) => mapped(one.name) || (one.need && !one.hasStart))
    .slice(0, PREVIEW_FIELDS);
  /** What a row will hold once added, so a name read as someone else's shows. */
  const shownIn = (at: Reading, field: AvalonEngineTransferField) => {
    const value = (isOwn(field.name) ? headFor(at) : at).values[field.name];
    const one = (part: unknown) => {
      const id = String(part);
      return field.kind === "date" || field.kind === "datetime"
        ? avalonDayName(id, localeOf(country))
        : (peopleNames.get(id) ??
            linked.get(id) ??
            field.choices?.find((choice) => choice.id === id)?.label ??
            id);
    };
    return value === undefined || field.kind === "money" || field.kind === "yesno"
      ? textOf(at, field.name)
      : Array.isArray(value)
        ? value.map(one).join(", ")
        : one(value);
  };
  const ready =
    judged.done &&
    commands.length > 0 &&
    readings.every((one) => one.state === "ok" || one.state === "skipped");
  const besideRows = judged.rows.flatMap((one) => one.sides);
  const linksAdded = new Set(judged.rows.flatMap((one) => one.links));
  const linkKinds = new Map(adding.map((one) => [one.kind, one.many]));
  const besides = [
    ...usedSides.map((side) => ({
      kind: side.kind,
      label: side.many,
      count: besideRows.filter((one) => one.kind === side.kind).length,
    })),
    ...[...linkKinds].map(([name, label]) => ({
      kind: name,
      label,
      count: [...linksAdded].filter((one) => one.kind === name).length,
    })),
  ];
  const check: AvalonEngineTransferCheck = {
    space: input.space,
    kind: input.kind,
    kindLabel,
    rows: csv.rows.length,
    ...(upload === undefined ? {} : { upload }),
    fields: allFields.map((field) =>
      neededWith.get(field.name)?.some(isSaid)
        ? { ...field, need: true }
        : isOwn(field.name) ||
            (!beside.includes(field) && newLinks.size > 0) ||
            (fields.includes(field) && !borrowed.has(field.name))
          ? field
          : { ...field, need: false },
    ),
    columns: guessed.map((one, index) => ({
      ...one,
      header: csv.headers[index] ?? one.header,
      target: targets[index]!,
      guessed: input.mapping === undefined ? one.guessed : one.target === targets[index],
    })),
    mapping,
    ready,
    willAdd: judged.rows.length,
    ...(besides.length === 0 ? {} : { beside: besides }),
    skippedCount: skipped.size,
    asks: {
      ...(nowhere.size === 0 ? {} : { fields: [...nowhere] }),
      ...(asksDates ? { dateFormat: true, dateExamples: [...dates.examples] } : {}),
      ...(assumed ? { currency: true } : {}),
      ...(asksMark ? { decimalMark: true } : {}),
      links: linkAsks,
      moreLinks,
      ...(offered.length === 0 ? {} : { newLinks: offered }),
      lookAlikes: lookAlikes.slice(0, SHOWN),
      lookAlikeRows: lookAlikes.map((one) => one.row),
    },
    problems: wrongs.slice(0, SHOWN),
    moreProblems: Math.max(0, wrongs.length - SHOWN),
    problemRows: [...new Set(wrongs.flatMap((one) => one.rows))],
    notices,
    ...(ahead.length === 0 ? {} : { ahead }),
    preview: readings.slice(0, PREVIEWED).map((at): AvalonEngineTransferPreviewRow => ({
      row: at.row,
      line: at.line,
      status: at.state,
      ...(headFor(at) === at ? {} : { joins: headFor(at).row }),
      values: Object.fromEntries(
        previewed.map((one) => [
          one.name,
          isOwn(one.name) || at.holds.has(splitTarget(one.name).side!) ? shownIn(at, one) : "",
        ]),
      ),
    })),
    // Another Space going live changes nothing here; one these rows answer to does.
    fingerprint: sha256Hex(
      keyOf([
        governingSpaces(
          company,
          new Set([kind.name, ...commands.flatMap((one) => (one.do === "add" ? [one.kind] : []))]),
        ).map((one) => [one.space, one.version]),
        input.space,
        commands,
        brought,
      ]),
    ),
  };
  return { check, commands, numbers: brought, fileName, upload, kindLabel, rows: csv.rows };
});

/** What rows an agent sent are called where a file's name would be. */
export const FROM_CHAT = "Rows from a chat";
export const PASTED = "Pasted rows";

export const ABOVE_NAMES = "Left out above the column names";
