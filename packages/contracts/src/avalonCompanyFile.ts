import * as Schema from "effect/Schema";
import { AvalonOrgId } from "./avalonChat.ts";
import type { AvalonHandoverThing } from "./avalonHandovers.ts";

/** Who reads a place besides the owners: everyone, whoever holds a hand-over, or the person it is about. */
export type AvalonCompanyFileReader = "everyone" | "self" | AvalonHandoverThing;

export interface AvalonCompanyFilePlace {
  /** Where it is in the file; `*` stands for any one name, as each person's handle. */
  readonly at: string;
  readonly label: string;
  /** Empty: owners alone. */
  readonly reads: ReadonlyArray<AvalonCompanyFileReader>;
  /** What an agent's change to it waits for: an owner's tap always, only when it gives more, or never. */
  readonly tap: "always" | "raising" | "never";
}

const place = (
  at: string,
  label: string,
  reads: AvalonCompanyFilePlace["reads"],
  tap: AvalonCompanyFilePlace["tap"],
): AvalonCompanyFilePlace => ({ at, label, reads, tap });

/**
 * Every place of the company file, in its order. The writer shows nothing that isn't here, so a new
 * value stays hidden until this says who reads it. The rows stay the truth; the file is written from them.
 */
export const AVALON_COMPANY_FILE_PLACES: ReadonlyArray<AvalonCompanyFilePlace> = [
  place("details.legal_name", "Legal name", ["everyone"], "always"),
  place("details.trading_name", "Trading name", ["everyone"], "never"),
  place("details.address", "Address", ["everyone"], "never"),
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
  place("people.*.kind", "Owner or member", ["everyone"], "always"),
  place("people.*.holds", "Holds", ["self"], "always"),
  place("people.*.mailboxes", "Mailboxes", ["self"], "always"),
  place("people.*.spaces", "Spaces", ["self"], "always"),
  place("people.*.spaces_closed", "Closed Spaces", [], "always"),
  place("kept_apart", "Kept apart", ["people"], "always"),
];

export const AvalonCompanyFileInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCompanyFileInput = typeof AvalonCompanyFileInput.Type;
/** The company as text, with only what the caller may see. */
export const AvalonCompanyFile = Schema.Struct({ text: Schema.String });
export type AvalonCompanyFile = typeof AvalonCompanyFile.Type;
