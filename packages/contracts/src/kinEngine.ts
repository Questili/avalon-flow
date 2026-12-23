import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinEngineFile, KinEngineUploads } from "./kinEngineFiles.ts";
import { KinDay } from "./kinMoney.ts";
import { KIN_ENGINE_NOTES_RPC_SCOPES, KinEngineNotesRpcs } from "./kinEngineNotes.ts";
import { KIN_ENGINE_HISTORY_RPC_SCOPES, KinEngineHistoryRpcs } from "./kinEngineHistory.ts";
import {
  KIN_ENGINE_PRINT_RPC_SCOPES,
  KinEnginePrintOption,
  KinEnginePrintRpcs,
} from "./kinEnginePrints.ts";
import { KIN_ENGINE_WAITS_RPC_SCOPES, KinEngineWaitsRpcs } from "./kinEngineWaits.ts";
import { KinEngineIcon } from "./kinEngineIcon.ts";
import { KinRequestId } from "./kinSchemas.ts";

export * from "./kinEngineFiles.ts";
export * from "./kinEngineIcon.ts";
export * from "./kinEngineHistory.ts";
import {
  KIN_ENGINE_TRIGGER_RPC_SCOPES,
  KinEngineNeed,
  KinEngineTriggerRpcs,
} from "./kinEngineTriggers.ts";

/**
 * Spaces that a definition describes: the host works out a page for one person, and every app
 * draws the same page with its own components. Nothing here knows what an invoice is.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
/** A step a record can stand at. `done` when a record there is finished, whatever else it holds. */
const Step = Schema.Struct({
  id: Schema.String,
  label: Words,
  done: Schema.optional(Schema.Boolean),
});

export const KinEngineValueType = Schema.Union([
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
export type KinEngineValueType = typeof KinEngineValueType.Type;

/** `null` is blank. A link the reader can't open has no id. Amounts are whole minor units. */
export const KinEngineCell = Schema.NullOr(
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
      files: Schema.Array(KinEngineFile),
    }),
  ]),
);
export type KinEngineCell = typeof KinEngineCell.Type;

/** It goes with these choices of other fields, all of them to hold. Else it is drawn only once filled in. */
const Applies = Schema.optional(
  Schema.Array(Schema.Struct({ field: Name, is: Schema.Array(Schema.String) })),
);

export const KinEngineColumn = Schema.Struct({
  name: Name,
  label: Words,
  type: KinEngineValueType,
  /** Worked out by a formula, so nobody types it. */
  worked: Schema.Boolean,
  /** This person may change it from a row or a record. */
  editable: Schema.Boolean,
  /** What says a record is late: these choices, or any "yes" and any amount above nothing. */
  late: Schema.optional(Schema.Union([Schema.Literal(true), Schema.Array(Schema.String)])),
  /** The date that ends the stay this one starts. It is in each row's `cells` even with no column. */
  until: Schema.optional(Name),
  applies: Applies,
});
export type KinEngineColumn = typeof KinEngineColumn.Type;

export const KinEngineFormField = Schema.Struct({
  name: Name,
  label: Words,
  type: KinEngineValueType,
  need: Schema.Boolean,
  start: Schema.optional(KinEngineCell),
  signed: Schema.optional(Schema.Boolean),
  /** The form asks for this under More, not at first. */
  more: Schema.optional(Schema.Boolean),
  applies: Applies,
});
export type KinEngineFormField = typeof KinEngineFormField.Type;

/** Something this person may do here. Never sent for something they may not. */
export const KinEngineDoable = Schema.Struct({
  /** "add", "edit", "reverse", or the name of a move. */
  id: Name,
  kind: Name,
  label: Words,
  asks: Schema.Array(KinEngineFormField),
  /** The app asks first. */
  confirm: Schema.Boolean,
  /** Nothing this person may do takes it back, so the question says so. */
  final: Schema.optional(Schema.Boolean),
  /**
   * On an add, when a new one is made up of rows added on its own page, so that page is what comes
   * next: the kinds those rows need there first.
   */
  holds: Schema.optional(Schema.Array(Name)),
  /** Where a move leaves the record. */
  to: Schema.optional(Name),
  /** The kind a move also adds one of, when this person may open it. */
  makes: Schema.optional(Name),
  /**
   * It adds one for each of a list: "fees". On the record's own page also how many it would add now
   * for this person, and then `what` is "95 fees".
   */
  adds: Schema.optional(Schema.Struct({ what: Words, count: Schema.optional(NonNegativeInt) })),
  /** By the stage it left, the move this person can take it back with at once. */
  back: Schema.optional(Schema.Record(Schema.String, Name)),
  /** By the stage it left, a short sequence of one-tap moves back when no single move returns. */
  backSteps: Schema.optional(Schema.Record(Schema.String, Schema.Array(Name))),
});
export type KinEngineDoable = typeof KinEngineDoable.Type;

export const KinEngineRow = Schema.Struct({
  id: RecordId,
  kind: Name,
  rev: NonNegativeInt,
  title: Schema.String,
  cells: Schema.Record(Schema.String, KinEngineCell),
  /** Ids from the block's `can` that fit this record now. */
  can: Schema.Array(Name),
  /** Where it stands, when this person may know and `cells` doesn't already say. */
  stage: Schema.optional(Name),
  /** Nothing is left to do on it, as its kind's `done` says. */
  done: Schema.optional(Schema.Boolean),
  /** The day it was waited for has passed and it isn't done. */
  late: Schema.optional(Schema.Boolean),
});
export type KinEngineRow = typeof KinEngineRow.Type;

/**
 * What a kind's own rules say that decides how its records are drawn. All of it comes from the
 * definition, so a screen keeps its shape as records arrive. A cell named here is in each row's
 * `cells` when this person may see it, even if no column shows it.
 */
export const KinEngineFacts = Schema.Struct({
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
});
export type KinEngineFacts = typeof KinEngineFacts.Type;

export const KinEngineFigure = Schema.Struct({
  name: Schema.String,
  label: Words,
  /** Which Space it comes from, when shown outside it. */
  from: Schema.optional(Words),
  type: KinEngineValueType,
  value: KinEngineCell,
  period: Schema.optional(Words),
  parts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        /** What a choice, a person or a record is called. A month, a day and a text say themselves. */
        label: Schema.optional(Words),
        value: KinEngineCell,
      }),
    ),
  ),
  /** It counts something late, and there is some now. */
  late: Schema.optional(Schema.Boolean),
  /** This person opens records it leaves out: what it adds up is hidden from them there. */
  partly: Schema.optional(Schema.Boolean),
});
export type KinEngineFigure = typeof KinEngineFigure.Type;

const BlockId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
export const KinEngineListBlock = Schema.TaggedStruct("list", {
  id: BlockId,
  label: Words,
  kind: Name,
  /** The first is how it opens. */
  views: Schema.Array(Schema.Literals(["rows", "board", "calendar"])),
  columns: Schema.Array(KinEngineColumn),
  /** What a board groups by; only a stage or a field this person may set. Always a column too. */
  by: Schema.optional(Name),
  /** What a calendar places records on, and what sizes them. */
  on: Schema.optional(Name),
  lasts: Schema.optional(Name),
  can: Schema.Array(KinEngineDoable),
  facts: Schema.optional(KinEngineFacts),
  rows: Schema.Array(KinEngineRow),
  count: NonNegativeInt,
  total: Schema.optional(KinEngineCell),
  /** The column `total` adds up, which is what its rows end with. */
  totals: Schema.optional(Name),
  groups: Schema.optional(
    Schema.Array(
      Schema.Struct({
        value: Schema.String,
        label: Words,
        count: NonNegativeInt,
        total: Schema.optional(KinEngineCell),
      }),
    ),
  ),
  next: Schema.optional(Schema.String),
  empty: Words,
  /** Set when the engine added this list because something links here. */
  from: Schema.optional(Words),
  /**
   * The block this list is another way in to, such as Team beside Mine: tabs in one place with one
   * search, in the order they arrive. When that block isn't on the page, the first of these leads.
   */
  insteadOf: Schema.optional(BlockId),
  /** It stands behind another tab, so only its count was read: ask for its rows when it is opened. */
  later: Schema.optional(Schema.Literal(true)),
});
export type KinEngineListBlock = typeof KinEngineListBlock.Type;
export const KinEngineBlockView = Schema.Union([
  Schema.TaggedStruct("figures", { id: BlockId, items: Schema.Array(KinEngineFigure) }),
  Schema.TaggedStruct("bars", { id: BlockId, label: Words, series: Schema.Array(KinEngineFigure) }),
  Schema.TaggedStruct("buttons", { id: BlockId, can: Schema.Array(KinEngineDoable) }),
  Schema.TaggedStruct("record", {
    id: BlockId,
    columns: Schema.Array(KinEngineColumn),
    row: KinEngineRow,
    /** The columns the page leads with, under the record's name. */
    lead: Schema.optional(Schema.Array(Name)),
  }),
  KinEngineListBlock,
]);
export type KinEngineBlockView = typeof KinEngineBlockView.Type;

export const KinEngineCard = Schema.Struct({
  space: Name,
  name: Words,
  version: NonNegativeInt,
  /** Its picture. Absent when it names none and nothing fits its words. */
  icon: Schema.optional(KinEngineIcon),
  screens: Schema.Array(Schema.Struct({ id: Name, label: Words })),
  kinds: Schema.Array(
    Schema.Struct({
      kind: Name,
      one: Words,
      many: Words,
      stages: Schema.Array(Step),
      /** This person may bring rows of it into this Space. */
      add: Schema.optional(Schema.Boolean),
    }),
  ),
  paused: Schema.Boolean,
  /** The Space it is a part of now. Someone who can open only the part still reads this name. */
  inside: Schema.optional(
    Schema.Struct({ space: Name, name: Words, icon: Schema.optional(KinEngineIcon) }),
  ),
});
export type KinEngineCard = typeof KinEngineCard.Type;
export const KinEnginePublished = Schema.Struct({
  ...KinEngineCard.fields,
  /**
   * What just went live with roles to give and nobody given one, so its owner is asked who should
   * have them. Absent when there is nothing to ask.
   */
  asks: Schema.optional(Schema.Array(Name)),
});
export type KinEnginePublished = typeof KinEnginePublished.Type;

export const KinEnginePageView = Schema.Struct({
  space: KinEngineCard,
  screen: Schema.Struct({ id: Name, title: Schema.String }),
  /** The newest change this page has seen. */
  seq: NonNegativeInt,
  /** The record this page is about, with everything this person may do to it. */
  about: Schema.optional(
    Schema.Struct({
      row: KinEngineRow,
      stage: Schema.optional(Name),
      can: Schema.Array(KinEngineDoable),
      facts: Schema.optional(KinEngineFacts),
      prints: Schema.optional(Schema.Array(KinEnginePrintOption)),
    }),
  ),
  blocks: Schema.Array(KinEngineBlockView),
  /** This Space's own page, while it holds no record this person may see. */
  unused: Schema.optional(Schema.Boolean),
});
export type KinEnginePageView = typeof KinEnginePageView.Type;

export const KinEnginePageInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  screen: Schema.optional(Name),
  record: Schema.optional(RecordId),
  /** Asks for the rows of a tab when it is opened, so the others come with their count (`later`). */
  oneTab: Schema.optional(Schema.Boolean),
});
export type KinEnginePageInput = typeof KinEnginePageInput.Type;

export const KinEngineListInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  screen: Name,
  record: Schema.optional(RecordId),
  block: BlockId,
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Name,
        is: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
        from: Schema.optional(KinDay),
        before: Schema.optional(KinDay),
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  sort: Schema.optional(Schema.Struct({ name: Name, down: Schema.Boolean })),
  group: Schema.optional(Name),
  cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
});
export type KinEngineListInput = typeof KinEngineListInput.Type;

export const KinEngineUnseenInput = Schema.Struct({
  orgId: KinOrgId,
  kind: Name,
  id: Schema.optional(RecordId),
  given: Schema.Record(
    Name,
    Schema.Union([Schema.String, Schema.Array(Schema.String).check(Schema.isMaxLength(100))]),
  ),
});
export type KinEngineUnseenInput = typeof KinEngineUnseenInput.Type;
export const KinEngineUnseen = Schema.Struct({
  person: Schema.String,
  name: Words,
  /** For an owner: the linked record that is closed to them, as this record calls it. */
  link: Schema.optional(Words),
});
export type KinEngineUnseen = typeof KinEngineUnseen.Type;

/**
 * What an app sends for a field: text, number, yes/no, or several texts or ids. An amount goes with
 * the currency the person saw, and is refused if the record keeps another.
 */
export const KinEngineSentField = Schema.NullOr(
  Schema.Union([
    Schema.String,
    Schema.Number,
    Schema.Boolean,
    Schema.Array(Schema.String),
    Schema.Struct({ minor: Schema.Int, currency: Schema.String }),
  ]),
);
export const KinEngineSentFields = Schema.Record(Schema.String, KinEngineSentField);
export const KinEngineCommand = Schema.Union([
  Schema.Struct({
    do: Schema.Literal("add"),
    kind: Name,
    as: Schema.optional(Name),
    with: KinEngineSentFields,
    notSameAs: Schema.optional(Schema.Array(RecordId)),
  }),
  Schema.Struct({
    do: Schema.Literal("edit"),
    id: RecordId,
    rev: Schema.optional(NonNegativeInt),
    with: KinEngineSentFields,
  }),
  Schema.Struct({
    do: Schema.Literal("move"),
    id: RecordId,
    rev: Schema.optional(NonNegativeInt),
    by: Name,
    with: Schema.optional(KinEngineSentFields),
  }),
  Schema.Struct({ do: Schema.Literal("reverse"), id: RecordId }),
]);
export type KinEngineCommand = typeof KinEngineCommand.Type;
/** All of these are saved, or none. Sending the same `requestId` again changes nothing. */
export const KinEngineActInput = Schema.Struct({
  orgId: KinOrgId,
  requestId: KinRequestId,
  commands: Schema.Array(KinEngineCommand).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  uploads: Schema.optional(KinEngineUploads),
});
export type KinEngineActInput = typeof KinEngineActInput.Type;
export const KinEngineActResult = Schema.Union([
  Schema.TaggedStruct("done", {
    seq: NonNegativeInt,
    wrote: Schema.Array(
      Schema.Struct({ id: RecordId, kind: Name, rev: NonNegativeInt, as: Schema.optional(Name) }),
    ),
  }),
  /** It looks like one that is already here. Send again with `notSameAs` to keep both. */
  Schema.TaggedStruct("same", { step: NonNegativeInt, like: Schema.Array(KinEngineRow) }),
  Schema.TaggedStruct("refused", {
    say: Words,
    step: NonNegativeInt,
    field: Schema.optional(Name),
    fix: Schema.Array(KinEngineRow),
  }),
]);
export type KinEngineActResult = typeof KinEngineActResult.Type;

export const KinEngineProblemLine = Schema.Struct({
  place: Schema.String,
  say: Schema.String,
  /** What would fit there, best first. */
  fits: Schema.Array(Schema.String),
  /** The shortest way to make it go wrong, one step a line. */
  steps: Schema.optional(Schema.Array(Schema.String)),
});
export const KinEngineCheckReport = Schema.Struct({
  /** "passed" only when every part finished. Out of time is "unfinished", never "passed". */
  result: Schema.Literals(["passed", "failed", "unfinished"]),
  problems: Schema.Array(KinEngineProblemLine),
  notices: Schema.Array(Schema.String),
  unchecked: Schema.Array(Schema.String),
  states: NonNegativeInt,
  ms: NonNegativeInt,
  engine: Schema.String,
});
export type KinEngineCheckReport = typeof KinEngineCheckReport.Type;
export const KinEngineCheckProgress = Schema.Union([
  Schema.TaggedStruct("working", { say: Words, done: NonNegativeInt, of: NonNegativeInt }),
  Schema.TaggedStruct("finished", { checkId: Schema.String, report: KinEngineCheckReport }),
]);
export type KinEngineCheckProgress = typeof KinEngineCheckProgress.Type;

/** What a Space can do once it is live, in plain lines. */
export const KinEngineCan = Schema.Struct({
  sees: Words,
  /** What it does by itself, one line each. */
  itself: Schema.Array(Words),
  /** Outside apps it works with. Empty when it connects to nothing. */
  connects: Schema.Array(KinEngineNeed),
});
export type KinEngineCan = typeof KinEngineCan.Type;

/** What an owner reads before the tap. Written by the host from the definition, never by an agent. */
export const KinEnginePublishCard = Schema.Struct({
  draftId: Schema.String,
  checkId: Schema.String,
  name: Words,
  /** It puts this earlier version back, as a new one. What people added since stays. */
  backTo: Schema.optional(NonNegativeInt),
  /** Access first, at most five lines. */
  lines: Schema.Array(Words).check(Schema.isMaxLength(5)),
  /** On the last card: all this Space can do, with nothing left out. */
  can: Schema.optional(KinEngineCan),
  question: Schema.optional(Schema.Struct({ ask: Words, answers: Schema.Array(Words) })),
  /** When there is more than fits one card: a tap on any but the last only says it was read. */
  part: Schema.optional(Schema.Struct({ at: NonNegativeInt, of: NonNegativeInt })),
});
export type KinEnginePublishCard = typeof KinEnginePublishCard.Type;
export const KinEngineDraftView = Schema.Struct({
  draftId: Schema.String,
  space: Name,
  body: Schema.String,
  rev: NonNegativeInt,
  /** The live version this draft would replace; null for a new Space. */
  over: Schema.NullOr(NonNegativeInt),
  /** It is this earlier version again. */
  backTo: Schema.optional(NonNegativeInt),
  problems: Schema.Array(KinEngineProblemLine),
  card: Schema.NullOr(KinEnginePublishCard),
  /** Every Space it brings with it: "Clients, Projects and Tasks". */
  name: Schema.optional(Words),
  icon: Schema.optional(KinEngineIcon),
  /** It is exactly what is live now, so there is nothing to publish. */
  live: Schema.optional(Schema.Boolean),
  /** A check of it is running; `kin.engine.check` joins that one. */
  checking: Schema.optional(Schema.Boolean),
  /** What the last check said, while it still holds for this draft. */
  report: Schema.optional(KinEngineCheckReport),
});
export type KinEngineDraftView = typeof KinEngineDraftView.Type;

/** A Space being built, for whoever may publish it. */
export const KinEngineDraftCard = Schema.Struct({
  draftId: Schema.String,
  name: Words,
  icon: Schema.optional(KinEngineIcon),
  /** Someone is already using this Space, and the draft would change it. */
  changes: Schema.Boolean,
});
export type KinEngineDraftCard = typeof KinEngineDraftCard.Type;
/** What a role gives of one kind, or of several it treats alike. Written by the host from the definition. */
export const KinEngineRoleLine = Schema.Struct({
  /** "Invoices and quotes". */
  of: Words,
  /** Which of them, said of whoever holds the role. */
  sees: Words,
  /** Absent when they can only look. */
  can: Schema.optional(Words),
  /** What of each is kept from them, the most telling first. */
  hides: Schema.optional(Words),
  /** Every hidden detail, when `hides` only counts some. */
  hidden: Schema.optional(Schema.Array(Words)),
  /** Whatever else is true of it and too long to lead with. */
  more: Schema.optional(Schema.Array(Words)),
});
export type KinEngineRoleLine = typeof KinEngineRoleLine.Type;
const Someone = Schema.Struct({ id: Schema.String, name: Words });
/** When, in milliseconds. */
const When = NonNegativeInt;
/**
 * What a role can't do by itself: records that follow others, such as visits their project, aren't
 * shown to who can't open those, and one that must be linked to another can't be added by them.
 */
export const KinEngineRoleNeed = Schema.Struct({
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
    Schema.Struct({ role: Name, name: Words, says: Schema.Array(KinEngineRoleLine) }),
  ),
  /** Who on the team can't open it now, holding this role or not. */
  people: Schema.Array(Schema.String),
  /** Giving this role to everyone would leave some of them without. */
  everyone: Schema.Boolean,
});
export type KinEngineRoleNeed = typeof KinEngineRoleNeed.Type;
/** One role in one Space, and who was given it there. */
export const KinEngineRolePart = Schema.Struct({
  space: Name,
  name: Words,
  /** Send it with `kin.engine.setRoles`: the words were written from this version. */
  version: NonNegativeInt,
  /** Empty when it opens nothing yet. */
  says: Schema.Array(KinEngineRoleLine),
  needs: Schema.optional(Schema.Array(KinEngineRoleNeed)),
});
export type KinEngineRolePart = typeof KinEngineRolePart.Type;
const Given = Schema.Struct({
  by: Someone,
  at: When,
  /** Only in these of its Spaces; absent when it is all of them. */
  only: Schema.optional(Schema.Array(Name)),
});
/** A role an owner can give. Spaces kept in one place give roles of the same name together. */
export const KinEngineRole = Schema.Struct({
  role: Name,
  name: Words,
  in: Schema.Array(KinEngineRolePart),
  /** Everyone on the team who isn't an owner has it, now and whoever joins later. */
  everyone: Schema.optional(Given),
  people: Schema.Array(Schema.Struct({ ...Someone.fields, ...Given.fields })),
});
export type KinEngineRole = typeof KinEngineRole.Type;
/** One role of one Space given or taken. `person` is null for everyone on the team. */
export const KinEngineRoleChange = Schema.Struct({
  space: Name,
  role: Name,
  person: Schema.NullOr(Schema.String),
  has: Schema.Boolean,
});
export type KinEngineRoleChange = typeof KinEngineRoleChange.Type;
/** Who can open a Space, and those kept inside it, and what each may do there, for its owners. */
export const KinEnginePeople = Schema.Struct({
  space: Name,
  name: Words,
  version: NonNegativeInt,
  /** They see and do everything, and hold no role. */
  owners: Schema.Array(Someone),
  roles: Schema.Array(KinEngineRole),
  /** Everyone else in the company, holding a role here or not. */
  team: Schema.Array(Someone),
  /** Why it can't be archived now: the Spaces that stand on it. Absent when it can. */
  stays: Schema.optional(Words),
});
export type KinEnginePeople = typeof KinEnginePeople.Type;

export const KinEngineVersion = Schema.Struct({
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
export type KinEngineVersion = typeof KinEngineVersion.Type;
/** One thing someone did to a Space itself: a sentence, never edited. */
export const KinEngineNote = Schema.Struct({
  seq: NonNegativeInt,
  at: When,
  by: Someone,
  say: Words,
});
export type KinEngineNote = typeof KinEngineNote.Type;
/** A Space put away. Its records, versions and roles are kept for when it comes back. */
export const KinEngineArchived = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(KinEngineIcon),
  version: NonNegativeInt,
  at: When,
  by: Someone,
  /** Roles everyone on the team gets back with it. */
  everyone: Schema.Array(Words),
  /** Who gets a role back with it, by name. */
  people: Schema.Array(Schema.Struct({ ...Someone.fields, role: Words })),
});
export type KinEngineArchived = typeof KinEngineArchived.Type;

/** Where a Space is now, and where it was among the ones beside it: place it there to undo it. */
export const KinEnginePlaced = Schema.Struct({
  into: Schema.NullOr(Name),
  was: Schema.NullOr(Schema.Struct({ space: Name, at: NonNegativeInt })),
});
export type KinEnginePlaced = typeof KinEnginePlaced.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
const OneSpace = Schema.Struct({ orgId: KinOrgId, space: Name });
/** There is a draft that was never published, and going back would write over it. */
const overDraft = Schema.optional(Schema.Boolean);
const Draft = Schema.Struct({ orgId: KinOrgId, draftId: Schema.String });
export const KinEngineRpcs = [
  Rpc.make("kin.engine.spaces", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: Schema.Struct({
      spaces: Schema.Array(KinEngineCard),
      /** Only for an owner, and only when there are any. */
      drafts: Schema.optional(Schema.Array(KinEngineDraftCard)),
    }),
    error,
  }),
  Rpc.make("kin.engine.page", { payload: KinEnginePageInput, success: KinEnginePageView, error }),
  Rpc.make("kin.engine.list", { payload: KinEngineListInput, success: KinEngineListBlock, error }),
  /**
   * Asked while a form is open: who a record is being given to that wouldn't be able to open it.
   * Nothing is refused for it. `given` holds the form's choices, people and links so far.
   */
  Rpc.make("kin.engine.unseen", {
    payload: KinEngineUnseenInput,
    success: Schema.Struct({ people: Schema.Array(KinEngineUnseen) }),
    error,
  }),
  Rpc.make("kin.engine.act", { payload: KinEngineActInput, success: KinEngineActResult, error }),
  Rpc.make("kin.engine.draftSave", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      space: Name,
      body: Schema.String.check(Schema.isMaxLength(200_000)),
      rev: Schema.optional(NonNegativeInt),
      /** Kinds this person wants beside a similar one the company already has. No agent can send this. */
      keep: Schema.optional(Schema.Array(Name).check(Schema.isMaxLength(20))),
    }),
    success: KinEngineDraftView,
    error,
  }),
  Rpc.make("kin.engine.draft", { payload: Draft, success: KinEngineDraftView, error }),
  /** The draft's own page over made-up records. Nothing real is read or written. */
  Rpc.make("kin.engine.draftPage", {
    payload: Schema.Struct({
      ...Draft.fields,
      screen: Schema.optional(Name),
      record: Schema.optional(RecordId),
    }),
    success: KinEnginePageView,
    error,
  }),
  Rpc.make("kin.engine.check", {
    payload: Draft,
    success: KinEngineCheckProgress,
    error,
    stream: true,
  }),
  Rpc.make("kin.engine.publish", {
    payload: Schema.Struct({
      ...Draft.fields,
      checkId: Schema.String,
      answer: Schema.optional(Words),
      /** Why, in the owner's own words. Kept with the version. */
      why: Schema.optional(Words.check(Schema.isMaxLength(200))),
    }),
    success: KinEnginePublished,
    error,
  }),
  Rpc.make("kin.engine.pause", {
    payload: Schema.Struct({ orgId: KinOrgId, space: Name, paused: Schema.Boolean }),
    success: KinEngineCard,
    error,
  }),
  /** Keeps a Space inside another, as one of its tabs, or takes it out. Changes nobody's access. */
  Rpc.make("kin.engine.place", {
    payload: Schema.Struct({
      ...OneSpace.fields,
      into: Schema.NullOr(Name),
      /** Its turn among what is there; last when absent. */
      at: Schema.optional(NonNegativeInt),
    }),
    success: KinEnginePlaced,
    error,
  }),
  Rpc.make("kin.engine.people", {
    payload: Schema.Struct({ ...OneSpace.fields, beside: Schema.optional(Schema.Array(Name)) }),
    success: KinEnginePeople,
    error,
  }),
  /**
   * One teammate's roles in every Space, for their own page. Each is a `KinEnginePeople` that names
   * nobody else; empty for an owner, who needs none.
   */
  Rpc.make("kin.engine.personSpaces", {
    payload: Schema.Struct({ orgId: KinOrgId, person: Schema.String }),
    success: Schema.Struct({ spaces: Schema.Array(KinEnginePeople) }),
    error,
  }),
  /**
   * Gives and takes roles, all or none. Open pages follow at once.
   */
  Rpc.make("kin.engine.setRoles", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      /** The Spaces whose words the owner read, as they were then. */
      read: Schema.Array(Schema.Struct({ space: Name, version: NonNegativeInt })),
      changes: Schema.NonEmptyArray(KinEngineRoleChange),
    }),
    success: KinEnginePeople,
    error,
  }),
  Rpc.make("kin.engine.versions", {
    payload: OneSpace,
    success: Schema.Struct({ name: Words, versions: Schema.Array(KinEngineVersion) }),
    error,
  }),
  /**
   * Drafts an earlier version again. It then takes its own check, card and tap, as any draft does.
   * `problems` says at once which records it couldn't hold, and why.
   */
  Rpc.make("kin.engine.goBack", {
    payload: Schema.Struct({ ...OneSpace.fields, version: NonNegativeInt, overDraft }),
    success: KinEngineDraftView,
    error,
  }),
  Rpc.make("kin.engine.notes", {
    payload: Schema.Struct({ ...OneSpace.fields, before: Schema.optional(NonNegativeInt) }),
    success: Schema.Struct({
      notes: Schema.Array(KinEngineNote),
      /** Send as `before` for older ones. */
      next: Schema.optional(NonNegativeInt),
    }),
    error,
  }),
  Rpc.make("kin.engine.archived", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: Schema.Struct({ spaces: Schema.Array(KinEngineArchived) }),
    error,
  }),
  /** Takes a Space out of everyone's way. Refused, naming them, while other Spaces stand on it. */
  Rpc.make("kin.engine.archive", { payload: OneSpace, success: KinEngineArchived, error }),
  /** Live again at once if nothing beside it changed; otherwise a draft to check first. */
  Rpc.make("kin.engine.bringBack", {
    payload: Schema.Struct({ ...OneSpace.fields, overDraft }),
    success: Schema.Union([
      Schema.TaggedStruct("live", { space: KinEngineCard }),
      Schema.TaggedStruct("draft", { draft: KinEngineDraftView }),
    ]),
    error,
  }),
  ...KinEngineNotesRpcs,
  ...KinEngineHistoryRpcs,
  ...KinEnginePrintRpcs,
  ...KinEngineTriggerRpcs,
  ...KinEngineWaitsRpcs,
] as const;

export const KIN_ENGINE_RPC_SCOPES = {
  ...KIN_ENGINE_NOTES_RPC_SCOPES,
  ...KIN_ENGINE_HISTORY_RPC_SCOPES,
  ...KIN_ENGINE_PRINT_RPC_SCOPES,
  "kin.engine.spaces": AuthKinChatScope,
  "kin.engine.page": AuthKinChatScope,
  "kin.engine.list": AuthKinChatScope,
  "kin.engine.unseen": AuthKinChatScope,
  "kin.engine.act": AuthKinChatScope,
  "kin.engine.draftSave": AuthKinChatScope,
  "kin.engine.draft": AuthKinChatScope,
  "kin.engine.draftPage": AuthKinChatScope,
  "kin.engine.check": AuthKinChatScope,
  "kin.engine.publish": AuthKinChatScope,
  "kin.engine.pause": AuthKinChatScope,
  "kin.engine.place": AuthKinChatScope,
  "kin.engine.people": AuthKinChatScope,
  "kin.engine.personSpaces": AuthKinChatScope,
  "kin.engine.setRoles": AuthKinChatScope,
  "kin.engine.versions": AuthKinChatScope,
  "kin.engine.goBack": AuthKinChatScope,
  "kin.engine.notes": AuthKinChatScope,
  "kin.engine.archived": AuthKinChatScope,
  "kin.engine.archive": AuthKinChatScope,
  "kin.engine.bringBack": AuthKinChatScope,
  ...KIN_ENGINE_TRIGGER_RPC_SCOPES,
  ...KIN_ENGINE_WAITS_RPC_SCOPES,
} as const;
