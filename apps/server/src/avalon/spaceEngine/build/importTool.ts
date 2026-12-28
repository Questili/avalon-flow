import {
  AvalonChatError,
  type AvalonEngineTransferCheck,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { turnChat } from "../../lead/Audience.ts";
import { cutText } from "../../text.ts";
import { countryNeeded, countryRefusal } from "../../work/companyProfile.ts";
import { askCountryHere } from "../../work/countryAsk.ts";
import type { Lead } from "../../work/leadWork.ts";
import { fold } from "../../work/nameMatch.ts";
import type { C, CKind } from "../lang.ts";
import { near } from "../parse.ts";
import { kindOfId } from "../reader.ts";
import { isIdHere } from "./records.ts";
import { saysAmount } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { askerIn, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SOME_STAY } from "../service/told.ts";
import { lastBatches, previewUndo } from "../transfer/batches.ts";
import { FROM_CHAT, type ImportInput, planImport } from "../transfer/importPlan.ts";
import { splitTarget } from "../transfer/sides.ts";
import { postImportCard, undoPrint } from "./importCard.ts";
import { readImportFile } from "./importFile.ts";
import {
  amountsShown,
  counted,
  importProblems,
  importWords,
  lowersOwed,
  sideNamed,
} from "./importWords.ts";
import { markShown } from "./outside.ts";
import type { SpaceTurn } from "./tools.ts";
import { listed } from "./words.ts";

/** Rows an agent writes out itself; a file it names can hold as many as any import. */
const ROWS_IN_WORDS = 5_000;

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const Cell = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]));
const Rows = Schema.Array(Schema.Int.check(Schema.isGreaterThan(0)));

export const SpaceImportInput = Schema.Struct({
  kind: Schema.optional(Schema.String).annotate({
    description: "What each row is, from space_map.",
  }),
  columns: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(100))).annotate({
    description:
      "One field per column, \"\" for one to leave out. stage: its step then. payments.amount: a field of a record that belongs to the row's. client.phone: a field of a linked record, added when it isn't here. With file, leave out to have them guessed.",
  }),
  rows: Schema.optional(
    Schema.Array(Schema.Array(Cell)).check(Schema.isMaxLength(ROWS_IN_WORDS)),
  ).annotate({
    description:
      "The rows, cleaned: names and numbers as they stand. For a second payment or line of one, repeat its row's number and fill in only that.",
  }),
  file: Schema.optional(Schema.String).annotate({
    description:
      "Instead of rows, when its columns fit: a file sent here by name, or its id in Files.",
  }),
  sheet: Schema.optional(Schema.String),
  same: Schema.optional(Schema.Record(Schema.String, Cell)).annotate({
    description: "One value for every row.",
  }),
  fix: Schema.optional(Schema.Record(Schema.String, Schema.Record(Schema.String, Cell))).annotate({
    description: 'By row: {"3": {"due": "2026-12-01"}}.',
  }),
  skip: Schema.optional(Rows).annotate({ description: "Rows to leave out." }),
  leave: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(100))).annotate({
    description:
      "Their columns you leave out, by heading, because no field here keeps what they say.",
  }),
  keep: Schema.optional(Rows).annotate({
    description: "Rows to add though they look like one already here.",
  }),
  dates: Schema.optional(Schema.Literals(["dmy", "mdy", "ymd"])),
  decimal: Schema.optional(Schema.Literals([".", ","])),
  note: Schema.optional(Schema.String).annotate({
    description: "For the card: what you left out or settled yourself, and why.",
  }),
  undo: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))).annotate({
    description:
      "Alone, to take back what they brought in as if it never was: how many of their last imports.",
  }),
  also: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(200))).annotate({
    description: "With undo: ids of records added beside them, to go too.",
  }),
  more: Schema.optional(Schema.Literal(true)).annotate({
    description: "They asked for more once these are in: the tap wakes you.",
  }),
});
export const SpaceImportResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    waiting: Schema.Literal(true),
    sheet: Schema.optional(Schema.String),
    sheets: Schema.optional(Schema.Array(Schema.String)),
    /** What the card says, written by the app. */
    card: Schema.String,
    say: Schema.String,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    say: Schema.String,
    /** All of them, each with its row. */
    problems: Schema.Array(Schema.String),
    /** How the file's columns were read, to send back put right. */
    columns: Schema.optional(Schema.Array(Schema.String)),
    headers: Schema.optional(Schema.Array(Schema.String)),
    sheets: Schema.optional(Schema.Array(Schema.String)),
  }),
]);

const SAID = 60;
const text = (cell: typeof Cell.Type) =>
  cell === null ? "" : cell === true ? "yes" : cell === false ? "no" : String(cell);
const texts = (record: Readonly<Record<string, typeof Cell.Type>>) =>
  Object.fromEntries(Object.entries(record).map(([name, cell]) => [name.trim(), text(cell)]));

const kindFor = (c: C, opens: (kind: string) => boolean, name: string) => {
  const kind = c.kinds[name];
  if (kind !== undefined && opens(name)) return Effect.succeed(kind);
  const here = near(name, Object.keys(c.kinds).filter(opens));
  return Effect.fail(
    invalid(
      `There is no kind "${name}"${here.length ? `. Did you mean ${here.slice(0, 3).join(", ")}?` : "."} space_map lists them.`,
    ),
  );
};

/** Where a column was sent and couldn't go: a field that isn't there, or not this person's to fill. */
const unfit = (
  asked: Iterable<string>,
  fields: ReadonlyArray<{ readonly name: string }>,
  reads: (name: string) => boolean,
) => {
  const names = fields.map((one) => one.name);
  return [...new Set(asked)].flatMap((name) => {
    if (names.includes(name)) return [];
    if (name === "stage" && reads(name))
      return [
        "This person can't bring these in at a later stage. Someone who may move them on has to.",
      ];
    if (reads(name)) return [`"${name}" isn't this person's to fill in here.`];
    const close = near(name, names).slice(0, 4).join(", ");
    return [`"${name}" isn't a field this can fill in. Closest: ${close}.`];
  });
};

type Plan = {
  readonly rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>;
  readonly check: AvalonEngineTransferCheck;
};
const FREE_SAID = 40;
/** The file's columns that would be dropped without anyone having said so, and where they could go. */
const loose = ({ rows, check }: Plan, kind: CKind, leave: ReadonlyArray<string>) => {
  const left = new Set(leave.map(fold));
  const isRowCount = (at: number) => {
    const cells = rows.flatMap((row) => row.cells[at]?.trim() || []);
    return cells.length > 1 && cells.every((cell, i) => cell === String(i + 1));
  };
  const those = check.columns.filter(
    ({ index, header, sample, target }) =>
      target === "skip" &&
      header !== "" &&
      sample !== "" &&
      !left.has(fold(header)) &&
      !isRowCount(index),
  );
  if (those.length === 0) return [];
  const used = new Set(check.columns.map((one) => one.target));
  const fit = check.columns.flatMap(({ header, target }) =>
    target === "skip" ? [] : [`${header} as ${target}`],
  );
  const free = check.fields.flatMap(({ name }) => (used.has(name) ? [] : [name]));
  const ends =
    kind.stages.length > 1
      ? `: one that ended keeps its row, at its stage (${kind.stages.join(", ")})`
      : "";
  return [
    `What these columns say goes nowhere yet: ${those.map(({ header, sample }) => `${header} ("${cutText(sample, 40)}")`).join(", ")}. Give each its field, or name it in leave if nothing here keeps it. Where one cell says two things, send cleaned rows instead of the file${fit.length === 0 ? "" : `, with ${listed(fit)} still`}. The card is where they confirm, so leave nothing out to ask about it first${ends}. Still free: ${free.slice(0, FREE_SAID).join(", ")}${free.length > FREE_SAID ? " and more" : ""}.`,
  ];
};

/** What a new one's form asks first to link to: without it a list can't say whose each one is. */
const unlinked = (check: Plan["check"], kind: CKind, said: ReadonlyArray<string>) =>
  (kind.d.asks ?? []).flatMap((name) => {
    const field = check.fields.find((one) => one.name === name);
    return field?.linkKind === undefined ||
      said.some((one) => one === name || one.startsWith(`${name}.`))
      ? []
      : [
          `No row says ${name} (${field.label}). Give the column that names it: one that isn't here yet is added with its row. If theirs doesn't say, put "${name}" in leave.`,
        ];
  });

/**
 * Rows the agent wrote out itself have no column left over to show that it dropped what was paid,
 * and each would come in owed in full. `amounts` are those that lower it (`lowersOwed`).
 */
export const unpaid = (
  amounts: ReadonlyArray<string>,
  input: Pick<typeof SpaceImportInput.Type, "columns" | "rows" | "same" | "fix" | "leave">,
) => {
  const says = (cell: typeof Cell.Type | undefined) => text(cell ?? null).trim() !== "";
  const given = new Set([
    ...(input.columns ?? []).flatMap((name, at) =>
      input.rows?.some((row) => says(row[at])) ? [name.trim()] : [],
    ),
    ...[input.same ?? {}, ...Object.values(input.fix ?? {})].flatMap((cells) =>
      Object.entries(cells).flatMap(([name, cell]) => (says(cell) ? [name.trim()] : [])),
    ),
  ]);
  const left = new Set((input.leave ?? []).map(sideNamed));
  if (
    amounts.length === 0 ||
    amounts.some((amount) => given.has(amount) || left.has(sideNamed(amount)))
  )
    return [];
  return [
    `No row says what was paid, so each would come in owed in full. Work out each one's from what they sent: "paid" is its whole total, "50%" half of it, a balance the total less that. Give it in ${amounts.join(" or ")}, with its day; where they give no day, use the record's own and say so in note. The card is where they confirm, so don't leave it out to ask first. Only if nothing they sent speaks of payment, put "${sideNamed(amounts[0]!)}" in leave.`,
  ];
};

export const NO_CARD_YET =
  "Nothing was added and there is no card yet. Put these right and send all of it again; ask the person only what the file and they haven't said.";
const STAYS_SAID = 5;
const STAYS_LINKS = 50;
/** One card to take back the person's last imports, each record exactly as it was added. */
const runUndo = Effect.fn("SpaceEngineTools.importUndo")(function* (
  lead: Lead,
  asker: SpaceAsker,
  c: C,
  { undo: count = 1, also = [], more }: typeof SpaceImportInput.Type,
) {
  const batches = yield* lastBatches(asker, count);
  if (batches.length === 0)
    return yield* invalid(
      "This person has brought nothing in that is still here. What someone else did is under Import in its Space.",
    );
  // One they can't open is answered like one there never was.
  const open = yield* asker.store.titles(asker.org, asker.who, also);
  const odd = also.find((id) => !isIdHere(c, id) || !open.has(id));
  if (odd !== undefined) return yield* invalid(`"${odd}" isn't a record's id here.`);
  const { gone, changed, kept, hidden, unseen, ...from } = yield* previewUndo(asker, batches, also);
  // Whoever wrote the names of what stays may have been outside the company.
  yield* markShown(lead, asker.store, asker.who, [...kept.map((one) => one.id), ...from.links]);
  const stays = [
    ...kept.slice(0, STAYS_SAID).map((one) => `Stays: ${one.title}. ${one.reason}`),
    ...(kept.length > STAYS_SAID ? [`${kept.length - STAYS_SAID} more stay.`] : []),
    ...(unseen ? [SOME_STAY] : []),
  ];
  if (gone.length === 0)
    return yield* invalid(
      `${unseen ? "There" : "None of it can be taken back now, so there"} is no card. ${stays.join(" ")}`,
    );
  const files = from.files.filter((file) => file !== FROM_CHAT);
  const byKind = Map.groupBy(gone, kindOfId);
  const kinds = [...new Set([...from.kinds, ...Object.keys(c.kinds)])].flatMap((kind) => {
    const ids = byKind.get(kind);
    return ids === undefined ? [] : [counted(c, kind, ids.length)];
  });
  // How many go would tell how many of the import don't.
  const question = !unseen
    ? `Take back ${listed(kinds)}?`
    : batches.length === 1
      ? "Take back the last import?"
      : `Take back the last ${batches.length} imports?`;
  const detail = [
    ...(files.length === 0 ? [] : [`From ${listed(files)}.`]),
    ...(changed === 0 ? [] : [`What you changed on ${changed} of them since goes too.`]),
    ...stays,
  ].join("\n");
  yield* postImportCard(lead, asker.orgId, {
    question,
    detail,
    button: "Take back",
    fingerprint: undoPrint({ gone, changed, kept, hidden }),
    more: more === true,
    undo: batches,
    also,
  });
  return {
    ok: true as const,
    waiting: true as const,
    card: `${question}\n${detail}`,
    say: `${from.links.length === 0 ? "" : `What stays is held by ${from.links.slice(0, STAYS_LINKS).join(", ")}${from.links.length > STAYS_LINKS ? " and more" : ""}. If those came with it, send this again with them in also: one card for all of it. `}Nothing goes until they tap. If the card holds too much or too little, send another undo and it takes this one's place. Don't repeat the card.`,
  };
});

/**
 * Checks rows, or a file's, as the Import page does, and puts all of them on one card. Saves
 * nothing: an import brings numbers and past steps with it, which only a person's tap may set.
 */
export const runImport = Effect.fn("SpaceEngineTools.import")(function* (
  lead: Lead,
  turn: SpaceTurn,
  input: typeof SpaceImportInput.Type,
) {
  const { orgId } = turn;
  const { store } = turn.build;
  if ((yield* turnChat(lead)) === undefined)
    return yield* invalid("There is no chat here to put the card in. Nothing was added.");
  if (input.undo === undefined && (input.rows === undefined) === (input.file === undefined))
    return yield* invalid("Send rows with their columns, or name a file.");
  const company = yield* store.company(orgId);
  const { c } = company;
  const personId = AvalonPersonId.make(turn.asker.personId);
  const asker = yield* askerIn(store, [{ _tag: "person", orgId, personId }], orgId);
  if (input.undo !== undefined) return yield* runUndo(lead, asker, c, input);
  if (input.kind === undefined) return yield* invalid("Say which kind each row is in kind.");
  const rights = rightsOf(c, asker.who);
  const kind = yield* kindFor(c, rights.opens, input.kind);
  const read =
    input.file === undefined
      ? undefined
      : yield* readImportFile(lead, orgId, turn.asker.home, input.file, input.sheet, input.decimal);
  const columns = input.columns?.map((one) => one.trim());
  if (input.rows !== undefined) {
    if (columns === undefined) return yield* invalid("Say which field each column is in columns.");
    const wide = input.rows.findIndex((row) => row.length > columns.length);
    if (wide >= 0)
      return yield* invalid(
        `Row ${wide + 1} has ${input.rows[wide]!.length} cells for ${columns.length} columns. Nothing was checked.`,
      );
  }
  const base: ImportInput = {
    orgId,
    space: kind.space,
    kind: kind.name,
    source: read?.source ?? {
      _tag: "rows",
      headers: columns!,
      rows: input.rows!.map((row) => columns!.map((_, at) => text(row[at] ?? null))),
    },
    ...(input.skip === undefined ? {} : { skipRows: input.skip }),
    ...(input.keep === undefined ? {} : { keepBoth: input.keep }),
    ...(input.fix === undefined
      ? {}
      : {
          edits: Object.fromEntries(
            Object.entries(input.fix).map(([row, cells]) => [row, texts(cells)]),
          ),
        }),
  };
  const guessed = columns ?? (yield* planImport(asker, base, true)).check.mapping.columns;
  const same = input.same === undefined ? undefined : texts(input.same);
  const targets = guessed.map((one) => (one === "" ? "skip" : one));
  const elsewhere = [
    ...Object.keys(same ?? {}),
    ...Object.values(base.edits ?? {}).flatMap(Object.keys),
  ];
  const said = [...targets.filter((one) => one !== "skip"), ...elsewhere];
  const checked: ImportInput = {
    ...base,
    mapping: {
      columns: targets,
      // A name that isn't here is added with the row that says it, and the card names each.
      adds: [...new Set(said.flatMap((one) => [one, splitTarget(one).side ?? one]))],
      ...(same === undefined ? {} : { same }),
      ...(input.dates === undefined ? {} : { dateFormat: input.dates }),
      ...(read && "normalized" in read
        ? { decimalMark: "." as const }
        : input.decimal === undefined
          ? {}
          : { decimalMark: input.decimal }),
    },
  };
  const plan = yield* planImport(asker, checked, true);
  const { check } = plan;
  const isMoney = (one: string) =>
    check.fields.some((field) => field.name === one && field.kind === "money");
  // Before its other problems: until then no amount can be read, so each would seem wrong.
  if ((said.some(isMoney) || saysAmount(c, plan.commands)) && (yield* countryNeeded(orgId)))
    return yield* yield* countryRefusal(orgId, {
      saved: true,
      answeringChooser: yield* askCountryHere(lead),
    });
  // Whoever wrote what is already here may have been outside the company.
  yield* markShown(
    lead,
    store,
    asker.who,
    [
      ...check.asks.links.flatMap((one) => one.candidates.map(({ id }) => id)),
      ...check.asks.lookAlikes.flatMap((one) => one.existing.map(({ id }) => id)),
    ].filter((id) => isIdHere(c, id)),
  );
  const headers = check.columns.map((one) => one.header);
  const problems = [
    ...(targets.length === headers.length || read === undefined
      ? []
      : [`The file has ${headers.length} columns and columns names ${targets.length}.`]),
    ...unfit(
      said,
      check.fields,
      (name) =>
        (name === "stage" ? kind.stages.length > 1 : name in kind.fields) &&
        rights.reads(kind.name, name),
    ),
    ...importProblems(check),
    ...(read === undefined
      ? unpaid(
          lowersOwed(c, kind).filter((name) => check.fields.some((field) => field.name === name)),
          input,
        )
      : loose(plan, kind, input.leave ?? [])),
    ...unlinked(check, kind, [...said, ...(input.leave ?? [])]),
  ];
  const back = {
    ...(read === undefined
      ? {}
      : {
          columns: check.columns.map((one) => (one.target === "skip" ? "" : one.target)),
          headers,
        }),
    ...(read !== undefined && "sheets" in read && input.sheet === undefined
      ? { sheets: read.sheets }
      : {}),
  };
  if (problems.length > 0 || !check.ready)
    return {
      ok: false as const,
      say: NO_CARD_YET,
      problems:
        problems.length === 0
          ? ["There is nothing to add."]
          : [
              ...problems.slice(0, SAID).map((one) => cutText(one, 2000)),
              ...(problems.length > SAID ? [`${problems.length - SAID} more like these.`] : []),
            ],
      ...back,
    };

  const { commands, numbers } = plan;
  const kinds = new Set(commands.flatMap((one) => (one.do === "add" ? [one.kind] : [])));
  const dry = yield* store.act(orgId, asker.who, {
    requestId: `dry:${check.fingerprint}`,
    via: "dry",
    commands,
    numbers,
    dry: true,
    shown: amountsShown(c, kinds),
  });
  if (!("ok" in dry))
    return yield* invalid("no" in dry ? dry.no : "One of these looks like one already here.");
  const skipped = (input.skip ?? []).filter((row) => row <= plan.rows.length);
  const words = yield* importWords(
    asker,
    c,
    plan,
    dry,
    skipped,
    input.leave ?? [],
    input.note?.trim() || undefined,
  );
  const where = outlinesFor(company).find((one) => one.space === kind.space)?.name ?? kind.space;
  const question = `Add ${words.count} to ${where}?`;
  const sheet = read && "sheet" in read ? read.sheet : undefined;
  const sheets = read && "sheets" in read ? read.sheets : undefined;
  const omitted = sheets?.filter((one) => one !== sheet) ?? [];
  const detail = sheet
    ? [
        `Sheet: “${sheet}”.`,
        ...(omitted.length
          ? [`Not imported: ${omitted.map((one) => `“${one}”`).join(", ")}.`]
          : []),
        words.detail,
      ].join("\n")
    : words.detail;
  yield* postImportCard(lead, orgId, {
    question,
    detail,
    button: cutText(`Add ${words.count}`, 40),
    fingerprint: check.fingerprint,
    more: input.more === true,
    own: turn.asker.owner ? undefined : words.own,
    sealed: {
      personId,
      input: checked,
      file: read?.from,
      title: words.added,
      text: `To take all of it back: Import in ${where}, Undo.`,
      rows: plan.rows.map((row) => row.cells.map((cell) => cell.trim()).join("\u001f")),
    },
  });
  return {
    ok: true as const,
    waiting: true as const,
    card: `${question}\n${detail}`,
    ...(sheet ? { sheet, sheets: sheets ?? [sheet] } : {}),
    say: [
      "Nothing is saved until they tap. Check the card against what they sent; if it is wrong, send all of it again and the new card takes its place. Don't repeat the card.",
      ...words.checks,
    ].join("\n"),
  };
});
