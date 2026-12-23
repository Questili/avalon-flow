import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  KIN_DOC_KINDS,
  KIN_LISTS_NEVER_TEAM,
  KinFieldValue,
  type KinRecordState,
  type KinWorkListName,
} from "@t3tools/contracts";

/**
 * The built-in lists and what each allows. Code depends on each, so they are fixed here; the
 * lists people define later (slice 5) get the same shape from configuration.
 */

/**
 * `docs` is Kin's own: its rows are docs, read and written through `docs.ts`. `deals` are written
 * only through `deals.ts`.
 */
export type ListName = KinWorkListName | "docs" | "deals";

type List = {
  readonly name: string;
  readonly prefix: string;
  readonly noun: string;
  readonly states: ReadonlyArray<KinRecordState>;
  readonly categories: ReadonlyArray<string>;
  /** Keys of `fields_json`; anything else is refused. */
  readonly fields: ReadonlyArray<string>;
};

const WATCHED_NUMBER_FIELDS: ReadonlyArray<string> = [
  "direction",
  "above",
  "below",
  "every",
  "spec",
  "source",
];

export const LISTS: Record<ListName, List> = {
  work: {
    name: "Work",
    prefix: "W",
    noun: "entry",
    states: ["open", "doing", "waiting", "done", "dropped"],
    categories: ["task", "issue", "obligation", "meeting"],
    // The project spine: a milestone's key, S/M/L, why its holder was picked, the doc section it
    // came from with that section's hash then, a meeting's people and place, the holder not
    // told yet that it is theirs, who is on it besides its holder (`person:<id>`, `agent:<id>`),
    // where a promise was made (`promises.ts`), and the person it was promised to (`person:<id>`).
    fields: [
      "milestone",
      "size",
      "reason",
      "untold",
      "fromDoc",
      "fromSection",
      "fromHash",
      "attendees",
      "where",
      "from",
      "alsoOn",
      "promisedTo",
    ],
  },
  clients: {
    name: "Clients",
    prefix: "C",
    noun: "client",
    states: ["open", "dropped"],
    // A prospect is a client we haven't sold to yet; the wire calls it a client (`prospect`).
    categories: ["client", "vendor", "prospect"],
    // Tax ids are configuration for invoices; computing tax is not Kin's. `source` is where it
    // came from and `tags` the company's own words for it.
    fields: [
      "terms",
      "address",
      "gstin",
      "accountsForTax",
      "placeOfSupply",
      "source",
      "tags",
      "nickname",
    ],
  },
  contacts: {
    name: "Contacts",
    prefix: "CT",
    noun: "contact",
    states: ["open", "dropped"],
    categories: [],
    // `emails` and `phones` hold every one, main first, only beside a second (`contactDetails.ts`).
    // `billing` is "true" on the one contact per client its invoices go to (`billingContact.ts`).
    fields: ["role", "email", "phone", "emails", "phones", "tags", "billing"],
  },
  projects: {
    name: "Projects",
    prefix: "P",
    noun: "project",
    states: ["open", "done", "dropped"],
    // None is an ordinary project; a campaign's `audience` is a tag (`tags.ts`).
    categories: ["campaign"],
    // `members` holds `person:<id>` and `agent:<id>`; days are `YYYY-MM-DD`; `noticeDays` a whole
    // number as text.
    fields: [
      "repos",
      "billing",
      "value",
      "billableHours",
      "hourlyRate",
      "hourlyCap",
      "agreedTotal",
      "startsOn",
      "renewsOn",
      "noticeDays",
      "members",
      "audience",
    ],
  },
  milestones: {
    name: "Milestones",
    prefix: "M",
    noun: "milestone",
    states: ["open", "done", "dropped"],
    categories: [],
    fields: [],
  },
  // The company's own goals: `measure` is a `KinGoalMeasure`, `target` money or a count as text,
  // `current` a manual goal's number, `startsOn` a day; due is the target date (`goals.ts`).
  goals: {
    name: "Goals",
    prefix: "G",
    noun: "goal",
    states: ["open", "done", "dropped"],
    categories: [],
    fields: ["measure", "target", "current", "unit", "startsOn", ...WATCHED_NUMBER_FIELDS],
  },
  // What we hope to win from a client or prospect: done is won, dropped is lost. `stage` is a stage
  // id of the company's own (`deals.ts`), `value` a `KinMoney` in any currency.
  deals: {
    name: "Deals",
    prefix: "DL",
    noun: "deal",
    states: ["open", "done", "dropped"],
    categories: [],
    fields: ["stage", "value", "source", "lostReason", "concerns"],
  },
  docs: {
    name: "Docs",
    prefix: "D",
    noun: "doc",
    // Archived is dropped; a doc is never done. Its category is its kind.
    states: ["open", "dropped"],
    categories: KIN_DOC_KINDS,
    // `home: "company"` files it as the company's own rather than a client's.
    fields: ["home"],
  },
};

export const PRESET_IDS = ["expenses", "invoices", "dates", "receipts", "quotes"] as const;

export const TEAM_LIST_RESERVED = [...Object.keys(LISTS), ...KIN_LISTS_NEVER_TEAM];

/** The true list, for a client that knows lists newer than `workListOf` reads them as. */
export const listNameOf = (registerId: string) =>
  registerId === "deals" ? { listName: "deals" as const } : {};

export type FieldValue = KinFieldValue;

export const isBuiltIn = (id: string): id is ListName => Object.hasOwn(LISTS, id);

export type FieldValues = Readonly<Record<string, FieldValue>>;

const FieldsJson = Schema.fromJsonString(Schema.Record(Schema.String, KinFieldValue));

const decodeFields = Schema.decodeUnknownOption(FieldsJson);

export const parseFields = (json: string): FieldValues =>
  Option.getOrElse(decodeFields(json), () => ({}));

export const fieldText = (fields: FieldValues, key: string) => {
  const value = fields[key];
  return typeof value === "string" ? value : null;
};

export const fieldList = (fields: FieldValues, key: string): ReadonlyArray<string> => {
  const value = fields[key];
  return Array.isArray(value) ? (value as ReadonlyArray<string>) : [];
};
