import * as Schema from "effect/Schema";
import { AvalonOrgId } from "./avalonChat.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { AVALON_HANDOVERS, type AvalonHandoverThing } from "./avalonHandovers.ts";

const text = Schema.optionalKey(Schema.String);
const flag = Schema.optionalKey(Schema.Boolean);
const names = Schema.Array(Schema.String);
const spaces = Schema.optionalKey(Schema.Record(Schema.String, names));
const limit = Schema.Union([Schema.Finite, Schema.Literal("none")]);
const roles = {
  spaces,
  /** Roles that open nothing now: their Space is put away, or no longer has them. */
  spaces_closed: spaces,
};

/**
 * The company file. Each value has a path that stays its own: people go by handle, holidays by day.
 * What isn't set, or isn't the reader's to see, is absent. Its order here is the order it is written
 * in. Numbers and codes a bank or tax office gave are text, so none loses a zero.
 */
export const AvalonCompany = Schema.Struct({
  details: Schema.optionalKey(
    Schema.Struct({
      legal_name: text,
      trading_name: text,
      address: text,
      phone: text,
      started_on: text,
      country: text,
      time_zone: text,
      logo: text,
      documents: Schema.optionalKey(
        Schema.Struct({ colour: text, second_colour: text, font: text, footer: text }),
      ),
    }),
  ),
  time: Schema.optionalKey(
    Schema.Struct({
      days_off: Schema.optionalKey(names),
      open: Schema.optionalKey(Schema.Tuple([Schema.String, Schema.String])),
      holidays: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
  money: Schema.optionalKey(Schema.Struct({ currency: text, year_starts: text })),
  tax: Schema.optionalKey(
    Schema.Struct({
      registered: flag,
      name: text,
      rate: text,
      prices_include: flag,
      number: text,
      income_tax_number: text,
      place_of_supply: text,
      usual_code: text,
      export_undertaking: text,
      export_undertaking_date: text,
      second: Schema.optionalKey(Schema.Struct({ name: text, rate: text, number: text })),
    }),
  ),
  bank: Schema.optionalKey(
    Schema.Struct({
      account_name: text,
      account_number: text,
      code: text,
      swift: text,
      bank: text,
      branch: text,
      upi: text,
    }),
  ),
  agents: Schema.optionalKey(
    Schema.Struct({
      answers_for_the_team: text,
      /** Absent where the computer doesn't keep to one. */
      daily_limit: Schema.optionalKey(
        Schema.Struct({ agents: limit, tasks: limit, teammates: limit }),
      ),
      company_memory: flag,
    }),
  ),
  services: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({ open_to: Schema.Literals(["everyone", "owners"]) }),
    ),
  ),
  /** What every teammate has besides their own. */
  everyone: Schema.optionalKey(Schema.Struct(roles)),
  people: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        name: text,
        kind: Schema.Literals(["owner", "member"]),
        holds: Schema.optionalKey(Schema.Array(Schema.Literals(AVALON_HANDOVERS))),
        mailboxes: Schema.optionalKey(names),
        ...roles,
      }),
    ),
  ),
  /** Who can't message whom. Two people are said once, under the handle that sorts first. */
  kept_apart: Schema.optionalKey(
    Schema.Struct({
      people: Schema.optionalKey(Schema.Record(Schema.String, names)),
      agents: Schema.optionalKey(Schema.Record(Schema.String, names)),
    }),
  ),
});
export type AvalonCompany = typeof AvalonCompany.Type;

type PathIn<T> = T extends ReadonlyArray<unknown> | string | number | boolean
  ? never
  : {
      [K in keyof T & string]:
        | (string extends K ? "*" : K)
        | `${string extends K ? "*" : K}.${PathIn<NonNullable<T[K]>>}`;
    }[keyof T & string];
/** Where a value is in the file; `*` stands for any one name, as each person's handle. */
export type AvalonCompanyPath = PathIn<AvalonCompany>;

/** Who reads a place besides the owners: everyone, whoever holds a hand-over, or the person it is about. */
export type AvalonCompanyFileReader = "everyone" | "self" | AvalonHandoverThing;

export interface AvalonCompanyFilePlace {
  readonly at: AvalonCompanyPath;
  readonly label: string;
  /** Empty: owners alone. */
  readonly reads: ReadonlyArray<AvalonCompanyFileReader>;
  /**
   * What an agent's change to it waits for: an owner's tap always, only when it gives more, or
   * never. `elsewhere`: the file only shows it, and it changes where it is kept.
   */
  readonly tap: "always" | "raising" | "never" | "elsewhere";
}

const place = (
  at: AvalonCompanyPath,
  label: string,
  reads: AvalonCompanyFilePlace["reads"],
  tap: AvalonCompanyFilePlace["tap"],
): AvalonCompanyFilePlace => ({ at, label, reads, tap });

/**
 * Who reads each place of `AvalonCompany`, and whose tap its changes need. The writer shows nothing
 * that isn't here, so a new value stays hidden until this says who reads it.
 */
export const AVALON_COMPANY_FILE_PLACES: ReadonlyArray<AvalonCompanyFilePlace> = [
  place("details.legal_name", "Legal name", ["everyone"], "always"),
  place("details.trading_name", "Trading name", ["everyone"], "never"),
  place("details.address", "Address", ["everyone"], "never"),
  place("details.phone", "Phone number", ["everyone"], "never"),
  place("details.started_on", "Company started on", ["company"], "never"),
  place("details.country", "Country", ["everyone"], "always"),
  place("details.time_zone", "Time zone", ["everyone"], "never"),
  place("details.logo", "Logo", ["company"], "never"),
  place("details.documents.colour", "Colour", ["company"], "never"),
  place("details.documents.second_colour", "Second colour", ["company"], "never"),
  place("details.documents.font", "Font", ["company"], "never"),
  place("details.documents.footer", "Footer", ["company"], "always"),
  place("time.days_off", "Days off", ["everyone"], "never"),
  place("time.open", "Working hours", ["everyone"], "never"),
  place("time.holidays", "Holidays", ["everyone"], "never"),
  place("money.currency", "Currency", ["everyone"], "always"),
  place("money.year_starts", "Year starts", ["company"], "always"),
  place("tax", "Tax", ["company"], "always"),
  place("bank", "Bank", ["company"], "always"),
  place("agents.answers_for_the_team", "Answers for the team", [], "never"),
  place("agents.daily_limit", "Daily limit", ["company"], "raising"),
  place("agents.company_memory", "Company memory", [], "raising"),
  place("services.*.open_to", "Services", ["connections"], "always"),
  place("everyone.spaces", "Everyone's Spaces", ["everyone"], "always"),
  place("everyone.spaces_closed", "Closed Spaces", [], "always"),
  place("people.*.name", "Name", ["everyone"], "elsewhere"),
  place("people.*.kind", "Owner or member", ["everyone"], "always"),
  place("people.*.holds", "Holds", ["self"], "always"),
  place("people.*.mailboxes", "Mailboxes", ["self"], "always"),
  place("people.*.spaces", "Spaces", ["self"], "always"),
  place("people.*.spaces_closed", "Closed Spaces", [], "always"),
  place("kept_apart", "Kept apart", ["people"], "always"),
];

export const AvalonCompanyFileInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCompanyFileInput = typeof AvalonCompanyFileInput.Type;
/** `AvalonCompany` as JSON text, with only what the caller may see. */
export const AvalonCompanyFile = Schema.Struct({ text: Schema.String });
export type AvalonCompanyFile = typeof AvalonCompanyFile.Type;

const AvalonCompanyValue = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Array(Schema.String),
]);
export type AvalonCompanyValue = typeof AvalonCompanyValue.Type;
/** One value that changed. Absent `was`: it wasn't set; absent `now`: it was cleared or taken. */
export const AvalonCompanyLine = Schema.Struct({
  /** Where in the file, `*` for a name: `bank.code`, `people.*.holds`. */
  at: Schema.String,
  /** What each `*` was called then: the person, then the Space. Both people of two kept apart. */
  names: Schema.Array(Schema.String),
  was: Schema.optionalKey(AvalonCompanyValue),
  now: Schema.optionalKey(AvalonCompanyValue),
});
export type AvalonCompanyLine = typeof AvalonCompanyLine.Type;

export const AvalonCompanyEntry = Schema.Struct({
  number: Schema.Int,
  at: IsoDateTime,
  /** `first`: as it was when history began. `outside`: found changed, with nothing saying how. */
  kind: Schema.Literals(["first", "change", "outside"]),
  /** Who changed it; absent for Avalon itself. */
  by: Schema.optionalKey(Schema.String),
  /** Who asked, where someone else approved it. */
  asked: Schema.optionalKey(Schema.String),
  /** It put back what an earlier entry changed. */
  undo: Schema.optionalKey(Schema.Literal(true)),
  lines: Schema.Array(AvalonCompanyLine),
  /** Something in it still stands and is the reader's to put back. */
  canUndo: Schema.Boolean,
});
export type AvalonCompanyEntry = typeof AvalonCompanyEntry.Type;

export const AvalonCompanyHistoryInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** Only entries older than this one. */
  before: Schema.optionalKey(Schema.Int),
});
export type AvalonCompanyHistoryInput = typeof AvalonCompanyHistoryInput.Type;
/** Newest first, with only the lines the caller may read. `before` asks for the next ones. */
export const AvalonCompanyHistory = Schema.Struct({
  entries: Schema.Array(AvalonCompanyEntry),
  before: Schema.optionalKey(Schema.Int),
});
export type AvalonCompanyHistory = typeof AvalonCompanyHistory.Type;

/** On an answer to a change: what it asked waits for an owner's tap, so it reads as it was. */
export const AvalonWaitsForOwner = { waitsForOwner: Schema.optionalKey(Schema.Literal(true)) };

export const AvalonCompanyUndoInput = Schema.Struct({ orgId: AvalonOrgId, number: Schema.Int });
export type AvalonCompanyUndoInput = typeof AvalonCompanyUndoInput.Type;
export const AvalonCompanyUndone = Schema.Struct({
  /** How many values it put back, left because they changed since, and sent to an owner. */
  undone: Schema.Int,
  left: Schema.Int,
  waiting: Schema.Int,
});
export type AvalonCompanyUndone = typeof AvalonCompanyUndone.Type;
