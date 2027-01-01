import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonUpdateConflicts } from "./avalonChat.ts";
import { AvalonEngineFile, AvalonEngineUploads } from "./avalonEngineFiles.ts";
import { AvalonDay } from "./avalonMoney.ts";
import { AvalonNumberYear, AvalonWentOut } from "./avalonOddDay.ts";
import { AVALON_ENGINE_NOTES_RPC_SCOPES, AvalonEngineNotesRpcs } from "./avalonEngineNotes.ts";
import {
  AVALON_ENGINE_HISTORY_RPC_SCOPES,
  AvalonEngineHistoryRpcs,
} from "./avalonEngineHistory.ts";
import {
  AVALON_ENGINE_PRINT_RPC_SCOPES,
  AvalonEnginePrintOption,
  AvalonEnginePrintRpcs,
} from "./avalonEnginePrints.ts";
import { AvalonEngineIcon } from "./avalonEngineIcon.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

export * from "./avalonEngineFiles.ts";
export * from "./avalonEngineIcon.ts";
export * from "./avalonEngineHistory.ts";
import {
  AVALON_ENGINE_TRIGGER_RPC_SCOPES,
  AvalonEngineNeed,
  AvalonEngineTriggerRpcs,
} from "./avalonEngineTriggers.ts";

/**
 * Spaces that a definition describes: the host works out a page for one person, and every app
 * draws the same page with its own components. Nothing here knows what an invoice is.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
/** A step a record can stand at. `done` when a record there is finished, whatever else it holds. */
const Step = Schema.Struct({
  id: Schema.String,
  label: Words,
  done: Schema.optional(Schema.Boolean),
});

export const AvalonEngineValueType = Schema.Union([
  Schema.TaggedStruct("number", {
    unit: Schema.optional(Words),
    places: Schema.optional(NonNegativeInt),
  }),
  Schema.TaggedStruct("money", {
    /** One value can hold several currencies, so there is no order to sort by. */
    mixed: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("date", { time: Schema.Boolean }),
  Schema.TaggedStruct("choice", {
    of: Schema.Array(Step),
  }),
  Schema.TaggedStruct("text", {
    long: Schema.optional(Schema.Boolean),
    as: Schema.optional(
      Schema.Literals([
        "phone",
        "email",
        "address",
        "web",
        // Checked, and a place picked, by what is known of the company's country.
        "place",
        "tax_number",
        "bank_code",
        "postcode",
      ]),
    ),
    many: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("person", { many: Schema.Boolean }),
  Schema.TaggedStruct("link", { kind: Name, many: Schema.Boolean }),
  Schema.TaggedStruct("file", { many: Schema.Boolean }),
  Schema.TaggedStruct("yesno", {}),
]);
export type AvalonEngineValueType = typeof AvalonEngineValueType.Type;

/** `null` is blank. A link the reader can't open has no id. Amounts are whole minor units. */
export const AvalonEngineCell = Schema.NullOr(
  Schema.Union([
    Schema.String,
    Schema.Number,
    Schema.Boolean,
    Schema.TaggedStruct("money", {
      amounts: Schema.Array(Schema.Struct({ minor: Schema.Int, currency: Schema.String })),
    }),
    Schema.TaggedStruct("texts", { texts: Schema.Array(Schema.String) }),
    Schema.TaggedStruct("links", {
      to: Schema.Array(Schema.Struct({ id: Schema.NullOr(RecordId), title: Schema.String })),
    }),
    Schema.TaggedStruct("people", {
      who: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    }),
    Schema.TaggedStruct("files", {
      files: Schema.Array(AvalonEngineFile),
    }),
  ]),
);
export type AvalonEngineCell = typeof AvalonEngineCell.Type;

/** It goes with these choices of other fields, all of them to hold. Else it is drawn only once filled in. */
const Applies = Schema.optional(
  Schema.Array(Schema.Struct({ field: Name, is: Schema.Array(Schema.String) })),
);

export const AvalonEngineColumn = Schema.Struct({
  name: Name,
  label: Words,
  type: AvalonEngineValueType,
  /** Worked out by a formula, so nobody types it. */
  worked: Schema.Boolean,
  /** This person may change it from a row or a record. */
  editable: Schema.Boolean,
  /** What says a record is late: these choices, or any "yes" and any amount above nothing. */
  late: Schema.optional(Schema.Union([Schema.Literal(true), Schema.Array(Schema.String)])),
  /** The date that ends the stay this one starts. It is in each row's `cells` even with no column. */
  until: Schema.optional(Name),
  /** An answer that isn't worth saying on a row, such as the stage most of its records are at. */
  quiet: Schema.optional(Name),
  /** What a new record starts with here, when it changes nothing: a record that still has it doesn't say it. */
  preset: Schema.optional(Schema.String),
  applies: Applies,
});
export type AvalonEngineColumn = typeof AvalonEngineColumn.Type;

export const AvalonEngineFormField = Schema.Struct({
  name: Name,
  label: Words,
  type: AvalonEngineValueType,
  need: Schema.Boolean,
  start: Schema.optional(AvalonEngineCell),
  /** What it starts as instead on something this person paid themselves: who paid, and that it is owed. */
  own: Schema.optional(AvalonEngineCell),
  /** An amount kept in the company's own currency, whatever the rest of the record is in. */
  currency: Schema.optional(Schema.String),
  signed: Schema.optional(Schema.Boolean),
  /** The form asks for this under More, not at first. */
  more: Schema.optional(Schema.Boolean),
  /** The link on this form whose record says what this starts as, such as an item's price. */
  from: Schema.optional(Name),
  /**
   * The day something happened, so one still to come is asked about before it is saved. `by` is the
   * link whose record went out first, such as a payment's invoice, and `after` that record.
   * With one of `drawn` filled in the money came in earlier, as an advance did. `counts` as on `AvalonOddDay`.
   * `number` is there at a step that gives a number with a year in it.
   */
  happened: Schema.optional(
    Schema.Struct({
      by: Schema.optional(Name),
      after: Schema.optional(AvalonWentOut),
      drawn: Schema.optional(Schema.Array(Name)),
      counts: Schema.optional(Schema.Literal(true)),
      number: Schema.optional(AvalonNumberYear),
    }),
  ),
  applies: Applies,
});
export type AvalonEngineFormField = typeof AvalonEngineFormField.Type;

/** Something this person may do here. Never sent for something they may not. */
export const AvalonEngineDoable = Schema.Struct({
  /** "add", "edit", "reverse", or the name of a move. */
  id: Name,
  kind: Name,
  label: Words,
  asks: Schema.Array(AvalonEngineFormField),
  /** The app asks first. */
  confirm: Schema.Boolean,
  /** Nothing this person may do takes it back, so the question says so. */
  final: Schema.optional(Schema.Boolean),
  /**
   * On an add, when a new one is made up of rows added on its own page, so that page is what comes
   * next: the kinds those rows need there first.
   */
  holds: Schema.optional(Schema.Array(Name)),
  /**
   * On an add of what can be paid already, when this person may record that it is: the day it was
   * bought, which is when it was paid, and the field for who paid it themselves.
   */
  pays: Schema.optional(
    Schema.Struct({
      day: Name,
      payer: Schema.optional(Name),
    }),
  ),
  /** Where a move leaves the record. */
  to: Schema.optional(Name),
  /** It leaves the record where it is and empties something on it, such as the project it is in. */
  empties: Schema.optional(Schema.Boolean),
  /** The kind a move also adds one of, when this person may open it. */
  makes: Schema.optional(Name),
  /**
   * It adds one for each of a list: "fees". On the record's own page also how many it would add now
   * for this person, and then `what` is "95 fees".
   */
  adds: Schema.optional(Schema.Struct({ what: Words, count: Schema.optional(NonNegativeInt) })),
  /**
   * On a final step of a kind that asks up front whose or what it is, but can go without: "Client".
   * On the record's own page only while all of those are empty, and then `labels` names them.
   */
  blanks: Schema.optional(Schema.Struct({ labels: Schema.optional(Schema.Array(Words)) })),
  /**
   * On removing what was posted, such as a payment: what goes, "₹20,000, Orbit Dental Care". Only the
   * record's own page says it; a list says that there is something to say.
   */
  removes: Schema.optional(Schema.Struct({ what: Schema.optional(Words) })),
  /** By the stage it left, the move this person can take it back with at once. */
  back: Schema.optional(Schema.Record(Schema.String, Name)),
  /** By the stage it left, a short sequence of one-tap moves back when no single move returns. */
  backSteps: Schema.optional(Schema.Record(Schema.String, Schema.Array(Name))),
});
export type AvalonEngineDoable = typeof AvalonEngineDoable.Type;

export const AvalonEngineRow = Schema.Struct({
  id: RecordId,
  kind: Name,
  rev: NonNegativeInt,
  title: Schema.String,
  cells: Schema.Record(Schema.String, AvalonEngineCell),
  /** Ids from the block's `can` that fit this record now. */
  can: Schema.Array(Name),
  /** Where it stands, when this person may know and `cells` doesn't already say. */
  stage: Schema.optional(Name),
  /** Nothing is left to do on it, as its kind's `done` says. */
  done: Schema.optional(Schema.Boolean),
  /** The day it was waited for has passed and it isn't done. */
  late: Schema.optional(Schema.Boolean),
  /** It keeps the number it has, so its own step's `happened.number` isn't for it. */
  numbered: Schema.optional(Schema.Literal(true)),
});
export type AvalonEngineRow = typeof AvalonEngineRow.Type;

/**
 * What a kind's own rules say that decides how its records are drawn. All of it comes from the
 * definition, so a screen keeps its shape as records arrive. A cell named here is in each row's
 * `cells` when this person may see it, even if no column shows it.
 */
export const AvalonEngineFacts = Schema.Struct({
  /** Only added and reversed: a ledger. */
  posted: Schema.optional(Schema.Boolean),
  /** The move its list offers as a circle to tap. */
  tick: Schema.optional(Name),
  /** The yes or no its list ticks in place. */
  check: Schema.optional(Name),
  /** A rule bounds what is left of a whole. */
  level: Schema.optional(Schema.Struct({ left: Name, of: Name })),
  /** When it is waited for. */
  due: Schema.optional(Name),
  /** The field holding who it waits on. */
  who: Schema.optional(Name),
  /** What that field is called, "Looked after by": a page doesn't always show the field. */
  whoSays: Schema.optional(Words),
  /** What the definition calls a late one, "Overdue", for a list or a page that doesn't show what says so. */
  late: Schema.optional(Words),
  /** What marks it late for another reason than `due`, as an overdue service: no days are counted for these. */
  lateApart: Schema.optional(Schema.Array(Name)),
});
export type AvalonEngineFacts = typeof AvalonEngineFacts.Type;

export const AvalonEngineFigure = Schema.Struct({
  name: Schema.String,
  label: Words,
  /** Which Space it comes from, when shown outside it. */
  from: Schema.optional(Words),
  type: AvalonEngineValueType,
  value: AvalonEngineCell,
  period: Schema.optional(Words),
  parts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        /** What a choice, a person or a record is called. A month, a day and a text say themselves. */
        label: Schema.optional(Words),
        value: AvalonEngineCell,
      }),
    ),
  ),
  /** It counts something late, and there is some now. */
  late: Schema.optional(Schema.Boolean),
  /** This person opens records it leaves out: what it adds up is hidden from them there. */
  partly: Schema.optional(Schema.Boolean),
  /** Their role opens only some of these records: how many, as "12 tasks". */
  of: Schema.optional(Words),
  /** The records it counts, as a list for each kind of them. Absent where no list can say it. */
  behind: Schema.optional(
    Schema.Array(Schema.Struct({ block: Schema.String, kind: Name, label: Words })),
  ),
});
export type AvalonEngineFigure = typeof AvalonEngineFigure.Type;
/** No block of a screen begins with it: a list that does holds the records behind a figure. */
export const AVALON_ENGINE_BEHIND = "=";
/** The list of only one part of a figure, and of only its amounts in one currency. */
export const avalonEngineBehindPart = (block: string, key: string, currency?: string): string =>
  [block, encodeURIComponent(key), ...(currency === undefined ? [] : [currency])].join("|");

/** Said in place of a read stopped at its limit: the host sends it and the apps know it by its words. */
export const AVALON_READ_STOPPED = "This took too long to load.";
/** A list behind a figure is named by that figure and its part, which may be a long text. */
export const AvalonEngineBlockId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1000),
);
const BlockId = AvalonEngineBlockId;
export const AvalonEngineListBlock = Schema.TaggedStruct("list", {
  id: BlockId,
  label: Words,
  kind: Name,
  /** The first is how it opens. */
  views: Schema.Array(Schema.Literals(["rows", "board", "calendar"])),
  columns: Schema.Array(AvalonEngineColumn),
  /** What a board groups by; only a stage or a field this person may set. Always a column too. */
  by: Schema.optional(Name),
  /** What a calendar places records on, and what sizes them. */
  on: Schema.optional(Name),
  lasts: Schema.optional(Name),
  can: Schema.Array(AvalonEngineDoable),
  facts: Schema.optional(AvalonEngineFacts),
  rows: Schema.Array(AvalonEngineRow),
  count: NonNegativeInt,
  total: Schema.optional(AvalonEngineCell),
  /** The column `total` adds up, which is what its rows end with. */
  totals: Schema.optional(Name),
  groups: Schema.optional(
    Schema.Array(
      Schema.Struct({
        value: Schema.String,
        label: Words,
        count: NonNegativeInt,
        total: Schema.optional(AvalonEngineCell),
      }),
    ),
  ),
  next: Schema.optional(Schema.String),
  empty: Words,
  /** Set when the engine added this list because something links here. */
  from: Schema.optional(Words),
  /**
   * The block whose place this list shares, such as Team beside Mine: tabs in one row with one
   * search, in the order they arrive. When that block isn't on the page, the first of these leads.
   */
  insteadOf: Schema.optional(BlockId),
  /** It stands behind another tab, so only its count was read: ask for its rows when it is opened. */
  later: Schema.optional(Schema.Literal(true)),
  /** Reading it took too long and was stopped: what to say in its place. It may well hold records. */
  stopped: Schema.optional(Words),
});
export type AvalonEngineListBlock = typeof AvalonEngineListBlock.Type;
export const AvalonEngineBlockView = Schema.Union([
  Schema.TaggedStruct("figures", { id: BlockId, items: Schema.Array(AvalonEngineFigure) }),
  Schema.TaggedStruct("bars", {
    id: BlockId,
    label: Words,
    series: Schema.Array(AvalonEngineFigure),
  }),
  Schema.TaggedStruct("buttons", { id: BlockId, can: Schema.Array(AvalonEngineDoable) }),
  Schema.TaggedStruct("record", {
    id: BlockId,
    columns: Schema.Array(AvalonEngineColumn),
    row: AvalonEngineRow,
    /** The columns the page leads with, under the record's name. */
    lead: Schema.optional(Schema.Array(Name)),
  }),
  AvalonEngineListBlock,
]);
export type AvalonEngineBlockView = typeof AvalonEngineBlockView.Type;

/** The list of promises, contracts and dates every company has. In no list of Spaces: Company opens it. */
export const AVALON_PROMISES_SPACE = "promises_and_dates";
export const AvalonEngineCard = Schema.Struct({
  readyMade: Schema.optional(Schema.Boolean),
  space: Name,
  name: Words,
  version: NonNegativeInt,
  /** Its picture. Absent when it names none and nothing fits its words. */
  icon: Schema.optional(AvalonEngineIcon),
  screens: Schema.Array(Schema.Struct({ id: Name, label: Words })),
  kinds: Schema.Array(
    Schema.Struct({
      kind: Name,
      one: Words,
      many: Words,
      stages: Schema.Array(Step),
      /** This person may bring rows of it into this Space. */
      add: Schema.optional(Schema.Boolean),
      /** Made to be read from mail, such as a bank's alert. */
      mail: Schema.optional(Schema.Boolean),
    }),
  ),
  paused: Schema.Boolean,
  /** The Space it is a part of now. Someone who can open only the part still reads this name. */
  inside: Schema.optional(
    Schema.Struct({ space: Name, name: Words, icon: Schema.optional(AvalonEngineIcon) }),
  ),
  /** The kind that takes what people paid themselves. Whether this one may add theirs is asked there. */
  ownMail: Schema.optional(Name),
});
export type AvalonEngineCard = typeof AvalonEngineCard.Type;
export const AvalonEnginePublished = Schema.Struct({
  ...AvalonEngineCard.fields,
  /**
   * What just went live with roles to give and nobody given one, so its owner is asked who should
   * have them. Absent when there is nothing to ask.
   */
  asks: Schema.optional(Schema.Array(Name)),
});
export type AvalonEnginePublished = typeof AvalonEnginePublished.Type;

export const AvalonEnginePageView = Schema.Struct({
  space: AvalonEngineCard,
  screen: Schema.Struct({ id: Name, title: Schema.String }),
  /** The company's day when this was drawn, or its story's on a draft: dates are read against it. */
  today: Schema.optional(Schema.String),
  /** The newest change this page has seen. */
  seq: NonNegativeInt,
  /** The record this page is about, with everything this person may do to it. */
  about: Schema.optional(
    Schema.Struct({
      row: AvalonEngineRow,
      stage: Schema.optional(Name),
      /** What the page leads with whose word already says that stage: "Overdue" of one issued. */
      stageSaidBy: Schema.optional(Name),
      can: Schema.Array(AvalonEngineDoable),
      facts: Schema.optional(AvalonEngineFacts),
      prints: Schema.optional(Schema.Array(AvalonEnginePrintOption)),
      /** It waits for an answer nobody in the company can be asked for, and what helps. */
      unasked: Schema.optional(Words),
    }),
  ),
  blocks: Schema.Array(AvalonEngineBlockView),
  /** The newest change to what this page's figures and lists are about, as far as this person may read it. */
  changed: Schema.optional(
    Schema.Struct({
      at: NonNegativeInt,
      by: Schema.optional(Schema.Struct({ id: Schema.String, name: Words })),
    }),
  ),
  /** This Space's own page, while it holds no record this person may see. */
  unused: Schema.optional(Schema.Boolean),
});
export type AvalonEnginePageView = typeof AvalonEnginePageView.Type;

export const AvalonEnginePageInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  screen: Schema.optional(Name),
  record: Schema.optional(RecordId),
  /** Asks for the rows of a tab when it is opened, so the others come with their count (`later`). */
  oneTab: Schema.optional(Schema.Boolean),
});
export type AvalonEnginePageInput = typeof AvalonEnginePageInput.Type;

/** Holds what the last row was sorted by, which may be the longest text a field keeps. */
export const AvalonEngineListCursor = Schema.String.check(Schema.isMaxLength(300_000));

export const AvalonEngineListInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  screen: Name,
  record: Schema.optional(RecordId),
  block: BlockId,
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Name,
        is: Schema.optional(
          Schema.Array(Schema.NullOr(Schema.String)).check(Schema.isMaxLength(100)),
        ),
        from: Schema.optional(AvalonDay),
        before: Schema.optional(AvalonDay),
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  sort: Schema.optional(Schema.Struct({ name: Name, down: Schema.Boolean })),
  group: Schema.optional(Name),
  cursor: Schema.optional(AvalonEngineListCursor),
});
export type AvalonEngineListInput = typeof AvalonEngineListInput.Type;

export const AvalonEngineUnseenInput = Schema.Struct({
  orgId: AvalonOrgId,
  kind: Name,
  id: Schema.optional(RecordId),
  given: Schema.Record(
    Name,
    Schema.Union([Schema.String, Schema.Array(Schema.String).check(Schema.isMaxLength(100))]),
  ),
});
export type AvalonEngineUnseenInput = typeof AvalonEngineUnseenInput.Type;
export const AvalonEngineUnseen = Schema.Struct({
  person: Schema.String,
  name: Words,
  /** For an owner: the linked record that is closed to them, as this record calls it. */
  link: Schema.optional(Words),
});
export type AvalonEngineUnseen = typeof AvalonEngineUnseen.Type;

/**
 * What an app sends for a field: text, number, yes/no, or several texts or ids. An amount goes with
 * the currency the person saw, and is refused if the record keeps another.
 */
export const AvalonEngineSentField = Schema.NullOr(
  Schema.Union([
    Schema.String,
    Schema.Number,
    Schema.Boolean,
    Schema.Array(Schema.String),
    Schema.Struct({ minor: Schema.Int, currency: Schema.String }),
  ]),
);
export const AvalonEngineSentFields = Schema.Record(Schema.String, AvalonEngineSentField);
export const AvalonEngineCommand = Schema.Union([
  Schema.Struct({
    do: Schema.Literal("add"),
    kind: Name,
    as: Schema.optional(Name),
    with: AvalonEngineSentFields,
    notSameAs: Schema.optional(Schema.Array(RecordId)),
    /** Paid already, in full, on its own day: its payment is saved with it. Only where `pays` is offered. */
    paid: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    do: Schema.Literal("edit"),
    id: RecordId,
    rev: Schema.optional(NonNegativeInt),
    with: AvalonEngineSentFields,
  }),
  Schema.Struct({
    do: Schema.Literal("move"),
    id: RecordId,
    rev: Schema.optional(NonNegativeInt),
    by: Name,
    with: Schema.optional(AvalonEngineSentFields),
  }),
  Schema.Struct({ do: Schema.Literal("reverse"), id: RecordId }),
]);
export type AvalonEngineCommand = typeof AvalonEngineCommand.Type;
/** All of these are saved, or none. Sending the same `requestId` again changes nothing. */
export const AvalonEngineActInput = Schema.Struct({
  orgId: AvalonOrgId,
  requestId: AvalonRequestId,
  commands: Schema.Array(AvalonEngineCommand).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  uploads: Schema.optional(AvalonEngineUploads),
  /** The save these take back, by the `seq` it answered with. */
  undoes: Schema.optional(NonNegativeInt),
});
export type AvalonEngineActInput = typeof AvalonEngineActInput.Type;
export const AvalonEngineActResult = Schema.Union([
  Schema.TaggedStruct("done", {
    seq: NonNegativeInt,
    wrote: Schema.Array(
      Schema.Struct({
        id: RecordId,
        kind: Name,
        rev: NonNegativeInt,
        as: Schema.optional(Name),
        /** Just added, and this person can't take it back: no app offers Undo for it. */
        final: Schema.optional(Schema.Literal(true)),
      }),
    ),
    /** Said of one sent with `undoes`, when some stayed on records this person can't open. */
    stayed: Schema.optional(Words),
    /** What went along with what was asked, such as the bank match of a payment taken back. */
    also: Schema.optional(Words),
  }),
  /** It looks like one that is already here. Send again with `notSameAs` to keep both. */
  Schema.TaggedStruct("same", { step: NonNegativeInt, like: Schema.Array(AvalonEngineRow) }),
  Schema.TaggedStruct("refused", {
    say: Words,
    step: NonNegativeInt,
    field: Schema.optional(Name),
    fix: Schema.Array(AvalonEngineRow),
    /**
     * Fields of an edit someone saved since the record was opened, as they stand now. Sent again
     * with this `rev`, the edit takes their place. `by` is null for the person's own other device.
     */
    over: Schema.optional(
      Schema.Struct({
        rev: NonNegativeInt,
        by: Schema.NullOr(Schema.String),
        cells: Schema.Record(Name, AvalonEngineCell),
      }),
    ),
  }),
]);
export type AvalonEngineActResult = typeof AvalonEngineActResult.Type;

export const AvalonEngineProblemLine = Schema.Struct({
  place: Schema.String,
  say: Schema.String,
  /** What would fit there, best first. */
  fits: Schema.Array(Schema.String),
  /** The shortest way to make it go wrong, one step a line. */
  steps: Schema.optional(Schema.Array(Schema.String)),
  /** The worked example that came out otherwise, as whoever wrote it told it. */
  example: Schema.optional(Schema.String),
});
/** A place, and what is hard there. `before` when it was so before the change that is checked. */
export const AvalonEngineHardLine = Schema.Struct({
  at: Schema.String,
  say: Schema.String,
  before: Schema.optional(Schema.Literal(true)),
});
export const AvalonEngineCheckReport = Schema.Struct({
  /** "passed" only when every part finished. Out of time is "unfinished", never "passed". */
  result: Schema.Literals(["passed", "failed", "unfinished"]),
  problems: Schema.Array(AvalonEngineProblemLine),
  notices: Schema.Array(Schema.String),
  unchecked: Schema.Array(Schema.String),
  /** What people would find hard in it, for whoever builds it. Nothing here stops it going live. */
  hard: Schema.optional(Schema.Array(AvalonEngineHardLine)),
  states: NonNegativeInt,
  ms: NonNegativeInt,
  engine: Schema.String,
});
export type AvalonEngineCheckReport = typeof AvalonEngineCheckReport.Type;
export const AvalonEngineCheckProgress = Schema.Union([
  Schema.TaggedStruct("working", { say: Words, done: NonNegativeInt, of: NonNegativeInt }),
  Schema.TaggedStruct("finished", { checkId: Schema.String, report: AvalonEngineCheckReport }),
]);
export type AvalonEngineCheckProgress = typeof AvalonEngineCheckProgress.Type;

/** The lines of a change's card, by what they answer. Whatever isn't there has nothing to say. */
export const AvalonEngineChangeSays = Schema.Struct({
  /** What is new: a ready-made update's own words, which the apps translate, or what was asked for. */
  news: Schema.Array(Words),
  /** What is removed, moved or needs a look. */
  goes: Schema.Array(Words),
  /** Who sees or does more or less than before, people and agents alike. */
  who: Schema.Array(Words),
  /** What it does by itself from then on. */
  itself: Schema.Array(Words),
  /** The rest, by what it is about: nothing here lets anyone do more, removes, sends or spends. */
  rest: Schema.Array(Schema.Struct({ about: Schema.optional(Words), lines: Schema.Array(Words) })),
});
export type AvalonEngineChangeSays = typeof AvalonEngineChangeSays.Type;

/** What an owner reads before the tap. Written by the host from the definition, never by an agent. */
export const AvalonEnginePublishCard = Schema.Struct({
  draftId: Schema.String,
  checkId: Schema.String,
  name: Words,
  /** It puts this earlier version back, as a new one. What people added since stays. */
  backTo: Schema.optional(NonNegativeInt),
  /** Nobody uses this Space yet. */
  isNew: Schema.Boolean,
  /** What people will notice, worst first: who sees or does more, then the rest. */
  lines: Schema.Array(Words),
  /** All a new Space does by itself, one line each. */
  itself: Schema.Array(Words),
  /** Outside apps it needs. */
  connects: Schema.Array(AvalonEngineNeed),
  /** `lines` of a change to a live Space, sorted. Absent on a new Space and from older hosts. */
  says: Schema.optional(AvalonEngineChangeSays),
});
export type AvalonEnginePublishCard = typeof AvalonEnginePublishCard.Type;
export const AvalonEngineDraftView = Schema.Struct({
  starterUpdate: Schema.optional(Schema.Boolean),
  starterRevision: Schema.optional(Words),
  conflicts: Schema.optional(AvalonUpdateConflicts),
  draftId: Schema.String,
  space: Name,
  body: Schema.String,
  rev: NonNegativeInt,
  /** When it was saved: what tells it from one that was discarded, whose `rev` counted from 1 too. */
  savedAt: Schema.optional(NonNegativeInt),
  /** The live version this draft would replace; null for a new Space. */
  over: Schema.NullOr(NonNegativeInt),
  /** It is this earlier version again. */
  backTo: Schema.optional(NonNegativeInt),
  problems: Schema.Array(AvalonEngineProblemLine),
  card: Schema.NullOr(AvalonEnginePublishCard),
  /** Every Space it brings with it: "Clients, Projects and Tasks". */
  name: Schema.optional(Words),
  icon: Schema.optional(AvalonEngineIcon),
  /** It is exactly what is live now, so there is nothing to publish. */
  live: Schema.optional(Schema.Boolean),
  /** A check of it is running; `avalon.engine.check` joins that one. */
  checking: Schema.optional(Schema.Boolean),
  /** What the last check said, while it still holds for this draft. */
  report: Schema.optional(AvalonEngineCheckReport),
});
export type AvalonEngineDraftView = typeof AvalonEngineDraftView.Type;

/** A Space being built, for whoever may publish it. */
export const AvalonEngineDraftCard = Schema.Struct({
  starterUpdate: Schema.optional(Schema.Boolean),
  draftId: Schema.String,
  name: Words,
  icon: Schema.optional(AvalonEngineIcon),
  /** Someone is already using this Space, and the draft would change it. */
  changes: Schema.Boolean,
});
export type AvalonEngineDraftCard = typeof AvalonEngineDraftCard.Type;
/** What a role gives of one kind, or of several it treats alike. Written by the host from the definition. */
export const AvalonEngineRoleLine = Schema.Struct({
  /** "Invoices and quotes". */
  of: Words,
  /** What of each they are shown, amounts and private details first. Absent when it is all, and nothing special. */
  shows: Schema.optional(Words),
  /** Which of them, said of whoever holds the role. */
  sees: Words,
  /** Absent when they can only look. */
  can: Schema.optional(Words),
  /** How much of each is kept from them: "32 details". */
  hides: Schema.optional(Words),
  /** Every hidden detail, by name. */
  hidden: Schema.optional(Schema.Array(Words)),
  /** Whatever else is true of it and too long to lead with. */
  more: Schema.optional(Schema.Array(Words)),
});
export type AvalonEngineRoleLine = typeof AvalonEngineRoleLine.Type;
const Someone = Schema.Struct({ id: Schema.String, name: Words });
/** When, in milliseconds. */
const When = NonNegativeInt;
/**
 * What a role can't do by itself: records that follow others, such as visits their project, aren't
 * shown to who can't open those, and one that must be linked to another can't be added by them.
 */
export const AvalonEngineRoleNeed = Schema.Struct({
  /** What they follow, said in the middle of a sentence: "projects". */
  follow: Words,
  /** What someone sees none of until they can open those: "visits or materials". */
  none: Schema.optional(Words),
  /** What they see only when it is linked to none of those. */
  some: Schema.optional(Words),
  /** What they may add, and can't: each has to be linked to one of those. */
  add: Schema.optional(Words),
  /** The Space that keeps what they follow. */
  space: Name,
  name: Words,
  version: NonNegativeInt,
  /** Its roles that would open it, and what each gives there. Empty when it has none to give. */
  roles: Schema.Array(
    Schema.Struct({
      role: Name,
      name: Words,
      says: Schema.Array(AvalonEngineRoleLine),
      glance: Schema.optional(Words),
    }),
  ),
  /** The one of them that gives least; absent when that isn't clear, so a person picks. */
  usual: Schema.optional(Name),
  /** Who on the team can't open it now, holding this role or not. */
  people: Schema.Array(Schema.String),
  /** Giving this role to everyone would leave some of them without. */
  everyone: Schema.Boolean,
});
export type AvalonEngineRoleNeed = typeof AvalonEngineRoleNeed.Type;
/** One role in one Space, and who was given it there. */
export const AvalonEngineRolePart = Schema.Struct({
  space: Name,
  name: Words,
  /** Send it with `avalon.engine.setRoles`: the words were written from this version. */
  version: NonNegativeInt,
  /** Empty when it opens nothing yet. */
  says: Schema.Array(AvalonEngineRoleLine),
  needs: Schema.optional(Schema.Array(AvalonEngineRoleNeed)),
});
export type AvalonEngineRolePart = typeof AvalonEngineRolePart.Type;
const Given = Schema.Struct({
  by: Someone,
  at: When,
  /** Only in these of its Spaces; absent when it is all of them. */
  only: Schema.optional(Schema.Array(Name)),
});
/** A role an owner can give. Spaces kept in one place give roles of the same name together. */
export const AvalonEngineRole = Schema.Struct({
  role: Name,
  name: Words,
  in: Schema.Array(AvalonEngineRolePart),
  /** All of `says` in one line: "Sees and adds expenses funded by them, with amounts." */
  glance: Schema.optional(Words),
  /** Everyone on the team who isn't an owner has it, now and whoever joins later. */
  everyone: Schema.optional(Given),
  people: Schema.Array(Schema.Struct({ ...Someone.fields, ...Given.fields })),
});
export type AvalonEngineRole = typeof AvalonEngineRole.Type;
/** One role of one Space given or taken. `person` is null for everyone on the team. */
export const AvalonEngineRoleChange = Schema.Struct({
  space: Name,
  role: Name,
  person: Schema.NullOr(Schema.String),
  has: Schema.Boolean,
});
export type AvalonEngineRoleChange = typeof AvalonEngineRoleChange.Type;
/** Who can open a Space, and those kept inside it, and what each may do there, for its owners. */
export const AvalonEnginePeople = Schema.Struct({
  space: Name,
  name: Words,
  version: NonNegativeInt,
  /** They see and do everything, and hold no role. */
  owners: Schema.Array(Someone),
  roles: Schema.Array(AvalonEngineRole),
  /** The role a teammate ordinarily gets here; absent when none clearly is, or from older hosts. */
  usual: Schema.optional(Name),
  /** Everyone else in the company, holding a role here or not. */
  team: Schema.Array(Someone),
  /** Why it can't be archived now: the Spaces that stand on it. Absent when it can. */
  stays: Schema.optional(Words),
  /**
   * What is open here that people are reminded of while it is on: how many, and the first few by
   * name. Absent when nothing is, and from older hosts.
   */
  quiet: Schema.optional(
    Schema.Struct({
      count: NonNegativeInt,
      first: Schema.Array(Words),
      /** Promises and dates goes on reminding of them, unless told not to. */
      goesOn: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type AvalonEnginePeople = typeof AvalonEnginePeople.Type;

export const AvalonEngineVersion = Schema.Struct({
  version: NonNegativeInt,
  at: When,
  /** Who tapped. */
  by: Someone,
  /** Their own words, when they gave any. */
  why: Schema.optional(Words),
  /** What changed, as the card they tapped said it. */
  says: Schema.Array(Words),
  live: Schema.Boolean,
  backTo: Schema.optional(NonNegativeInt),
});
export type AvalonEngineVersion = typeof AvalonEngineVersion.Type;
export const AvalonEngineRestored = Schema.Union([
  Schema.TaggedStruct("live", {
    /** The number it went live again under. */
    version: NonNegativeInt,
    /** The one it took the place of. */
    was: NonNegativeInt,
    /** What people will notice, worst first. */
    says: Schema.Array(Words),
  }),
  /** Nothing changed yet: who would see what was written while they couldn't, to go on or not. */
  Schema.TaggedStruct("asks", { says: Schema.Array(Words) }),
]);
export type AvalonEngineRestored = typeof AvalonEngineRestored.Type;
/** One thing someone did to a Space itself: a sentence, never edited. */
export const AvalonEngineNote = Schema.Struct({
  seq: NonNegativeInt,
  at: When,
  by: Someone,
  say: Words,
});
export type AvalonEngineNote = typeof AvalonEngineNote.Type;
/** A Space put away. Its records, versions and roles are kept for when it comes back. */
export const AvalonEngineArchived = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(AvalonEngineIcon),
  version: NonNegativeInt,
  at: When,
  by: Someone,
  /** Roles everyone on the team gets back with it. */
  everyone: Schema.Array(Words),
  /** Who gets a role back with it, by name. */
  people: Schema.Array(Schema.Struct({ ...Someone.fields, role: Words })),
  /** How many open records nobody is reminded of since. Absent when none, and from older hosts. */
  quiet: Schema.optional(NonNegativeInt),
});
export type AvalonEngineArchived = typeof AvalonEngineArchived.Type;

/** Where a Space is now, and where it was among the ones beside it: place it there to undo it. */
export const AvalonEnginePlaced = Schema.Struct({
  into: Schema.NullOr(Name),
  was: Schema.NullOr(Schema.Struct({ space: Name, at: NonNegativeInt })),
});
export type AvalonEnginePlaced = typeof AvalonEnginePlaced.Type;

export const AvalonEngineNewer = Schema.Struct({
  applied: Schema.optional(
    Schema.Struct({
      name: Words,
      space: Name,
      revision: Words,
      version: NonNegativeInt,
      previous: NonNegativeInt,
    }),
  ),
  name: Schema.optional(Words),
  /** Absent on older hosts. A holder's page can offer a change to a Space inside it. */
  offer: Schema.optional(
    Schema.Struct({
      space: Name,
      revision: Words,
      lines: Schema.Array(Words),
    }),
  ),
});
export type AvalonEngineNewer = typeof AvalonEngineNewer.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
const OneSpace = Schema.Struct({ orgId: AvalonOrgId, space: Name });
/** There is a draft that was never published, and going back would write over it. */
const overDraft = Schema.optional(Schema.Boolean);
/** Its reminders stop with it. Left out, what is still due goes on from Promises and dates. */
const letGo = Schema.optional(Schema.Boolean);
const Draft = Schema.Struct({ orgId: AvalonOrgId, draftId: Schema.String });
export const AvalonEngineRpcs = [
  Rpc.make("avalon.engine.spaces", {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: Schema.Struct({
      spaces: Schema.Array(AvalonEngineCard),
      /** Only for an owner, and only when there are any. */
      drafts: Schema.optional(Schema.Array(AvalonEngineDraftCard)),
    }),
    error,
  }),
  Rpc.make("avalon.engine.page", {
    payload: AvalonEnginePageInput,
    success: AvalonEnginePageView,
    error,
  }),
  Rpc.make("avalon.engine.list", {
    payload: AvalonEngineListInput,
    success: AvalonEngineListBlock,
    error,
  }),
  /**
   * Asked while a form is open: who a record is being given to that wouldn't be able to open it.
   * Nothing is refused for it. `given` holds the form's choices, people and links so far.
   */
  Rpc.make("avalon.engine.unseen", {
    payload: AvalonEngineUnseenInput,
    success: Schema.Struct({ people: Schema.Array(AvalonEngineUnseen) }),
    error,
  }),
  Rpc.make("avalon.engine.act", {
    payload: AvalonEngineActInput,
    success: AvalonEngineActResult,
    error,
  }),
  /** For good. `rev` is the one they looked at: a newer one stays. */
  Rpc.make("avalon.engine.draftDiscard", {
    payload: Schema.Struct({ ...Draft.fields, rev: NonNegativeInt }),
    success: Schema.Void,
    error,
  }),
  Rpc.make("avalon.engine.draft", { payload: Draft, success: AvalonEngineDraftView, error }),
  Rpc.make("avalon.engine.check", {
    payload: Draft,
    success: AvalonEngineCheckProgress,
    error,
    stream: true,
  }),
  Rpc.make("avalon.engine.publish", {
    payload: Schema.Struct({
      ...Draft.fields,
      checkId: Schema.String,
      /** Why, in the owner's own words. Kept with the version. */
      why: Schema.optional(Words.check(Schema.isMaxLength(200))),
    }),
    success: AvalonEnginePublished,
    error,
  }),
  Rpc.make("avalon.engine.pause", {
    payload: Schema.Struct({ ...OneSpace.fields, paused: Schema.Boolean, letGo }),
    success: AvalonEngineCard,
    error,
  }),
  /** Keeps a Space inside another, as one of its tabs, or takes it out. Changes nobody's access. */
  Rpc.make("avalon.engine.place", {
    payload: Schema.Struct({
      ...OneSpace.fields,
      into: Schema.NullOr(Name),
      /** Its turn among what is there; last when absent. */
      at: Schema.optional(NonNegativeInt),
    }),
    success: AvalonEnginePlaced,
    error,
  }),
  Rpc.make("avalon.engine.people", {
    payload: Schema.Struct({ ...OneSpace.fields, beside: Schema.optional(Schema.Array(Name)) }),
    success: AvalonEnginePeople,
    error,
  }),
  /**
   * One teammate's roles in every Space, for their own page. Each is a `AvalonEnginePeople` that names
   * nobody else; empty for an owner, who needs none.
   */
  Rpc.make("avalon.engine.personSpaces", {
    payload: Schema.Struct({ orgId: AvalonOrgId, person: Schema.String }),
    success: Schema.Struct({ spaces: Schema.Array(AvalonEnginePeople) }),
    error,
  }),
  /**
   * Gives and takes roles, all or none. Open pages follow at once.
   */
  Rpc.make("avalon.engine.setRoles", {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      /** The Spaces whose words the owner read, as they were then. */
      read: Schema.Array(Schema.Struct({ space: Name, version: NonNegativeInt })),
      changes: Schema.NonEmptyArray(AvalonEngineRoleChange),
    }),
    success: AvalonEnginePeople,
    error,
  }),
  /**
   * Asks the owners to open a Space to whoever asks. The answer is the same whether or not there is
   * one, and an owner's No isn't asked over again.
   */
  Rpc.make("avalon.engine.askToOpen", { payload: OneSpace, success: Schema.Struct({}), error }),
  Rpc.make("avalon.engine.versions", {
    payload: OneSpace,
    success: Schema.Struct({
      name: Words,
      versions: Schema.Array(AvalonEngineVersion),
      /** This one is being put back now: whether it still passes takes a while to say. */
      going: Schema.optional(NonNegativeInt),
      /** The last try at this one changed nothing, and why, for owners who weren't there to hear it. */
      refused: Schema.optional(Schema.Struct({ version: NonNegativeInt, say: Words })),
    }),
    error,
  }),
  /**
   * Puts an earlier version back at once, as a new one, or says in one sentence what stands in the
   * way and changes nothing. `over` is the version they saw live. Undo sends `was` as `version`.
   * One that `asks` goes on when it is sent again with those lines as `shown`.
   */
  Rpc.make("avalon.engine.restore", {
    payload: Schema.Struct({
      ...OneSpace.fields,
      version: NonNegativeInt,
      over: NonNegativeInt,
      /** What it asked about, as they read it before going on. */
      shown: Schema.optional(Schema.Array(Words)),
    }),
    success: AvalonEngineRestored,
    error,
  }),
  Rpc.make("avalon.engine.notes", {
    payload: Schema.Struct({ ...OneSpace.fields, before: Schema.optional(NonNegativeInt) }),
    success: Schema.Struct({
      notes: Schema.Array(AvalonEngineNote),
      /** Send as `before` for older ones. */
      next: Schema.optional(NonNegativeInt),
    }),
    error,
  }),
  Rpc.make("avalon.engine.archived", {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: Schema.Struct({ spaces: Schema.Array(AvalonEngineArchived) }),
    error,
  }),
  /** Takes a Space out of everyone's way. Refused, naming them, while other Spaces stand on it. */
  Rpc.make("avalon.engine.archive", {
    payload: Schema.Struct({ ...OneSpace.fields, letGo }),
    success: AvalonEngineArchived,
    error,
  }),
  /** Live again at once if nothing beside it changed; otherwise a draft to check first. */
  Rpc.make("avalon.engine.bringBack", {
    payload: Schema.Struct({ ...OneSpace.fields, overDraft }),
    success: Schema.Union([
      Schema.TaggedStruct("live", { space: AvalonEngineCard }),
      Schema.TaggedStruct("draft", { draft: AvalonEngineDraftView }),
    ]),
    error,
  }),
  /**
   * What the ready-made Space it began from is called, while that has something that fits this one.
   * Asked by itself, since trying that out takes a moment.
   */
  Rpc.make("avalon.engine.newer", {
    payload: Schema.Struct({ ...OneSpace.fields, onPage: Schema.optional(Schema.Boolean) }),
    success: AvalonEngineNewer,
    error,
  }),
  Rpc.make("avalon.engine.dismissNewer", {
    payload: Schema.Struct({
      ...OneSpace.fields,
      revision: Words,
      retire: Schema.optional(Schema.Struct({ rev: NonNegativeInt, savedAt: NonNegativeInt })),
    }),
    success: Schema.Void,
    error,
  }),
  /**
   * Drafts what is new in the ready-made Space it began from, over everything changed here since. As
   * any draft it takes its own check, card and tap. `waits`: another draft is there, and `overDraft`
   * replaces it.
   */
  Rpc.make("avalon.engine.takeNewer", {
    payload: Schema.Struct({ ...OneSpace.fields, overDraft }),
    success: Schema.Union([
      Schema.TaggedStruct("draft", { draft: AvalonEngineDraftView }),
      Schema.TaggedStruct("waits", {}),
    ]),
    error,
  }),
  ...AvalonEngineNotesRpcs,
  ...AvalonEngineHistoryRpcs,
  ...AvalonEnginePrintRpcs,
  ...AvalonEngineTriggerRpcs,
] as const;

export const AVALON_ENGINE_RPC_SCOPES = {
  ...AVALON_ENGINE_NOTES_RPC_SCOPES,
  ...AVALON_ENGINE_HISTORY_RPC_SCOPES,
  ...AVALON_ENGINE_PRINT_RPC_SCOPES,
  "avalon.engine.spaces": AuthAvalonChatScope,
  "avalon.engine.page": AuthAvalonChatScope,
  "avalon.engine.list": AuthAvalonChatScope,
  "avalon.engine.unseen": AuthAvalonChatScope,
  "avalon.engine.act": AuthAvalonChatScope,
  "avalon.engine.draftDiscard": AuthAvalonChatScope,
  "avalon.engine.draft": AuthAvalonChatScope,
  "avalon.engine.check": AuthAvalonChatScope,
  "avalon.engine.publish": AuthAvalonChatScope,
  "avalon.engine.pause": AuthAvalonChatScope,
  "avalon.engine.place": AuthAvalonChatScope,
  "avalon.engine.people": AuthAvalonChatScope,
  "avalon.engine.personSpaces": AuthAvalonChatScope,
  "avalon.engine.setRoles": AuthAvalonChatScope,
  "avalon.engine.askToOpen": AuthAvalonChatScope,
  "avalon.engine.versions": AuthAvalonChatScope,
  "avalon.engine.restore": AuthAvalonChatScope,
  "avalon.engine.notes": AuthAvalonChatScope,
  "avalon.engine.archived": AuthAvalonChatScope,
  "avalon.engine.archive": AuthAvalonChatScope,
  "avalon.engine.bringBack": AuthAvalonChatScope,
  "avalon.engine.newer": AuthAvalonChatScope,
  "avalon.engine.dismissNewer": AuthAvalonChatScope,
  "avalon.engine.takeNewer": AuthAvalonChatScope,
  ...AVALON_ENGINE_TRIGGER_RPC_SCOPES,
} as const;
