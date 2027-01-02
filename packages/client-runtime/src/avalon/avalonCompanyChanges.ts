import {
  AVALON_COMPANY_FILE_PLACES,
  type AvalonCompanyEntry,
  type AvalonCompanyLine,
  type AvalonCompanyUndone,
} from "@t3tools/contracts/avalonCompanyFile";
import { msg, type M } from "gt-i18n";

import { avalonCountryName } from "./avalonCompanyProfile.ts";
import { AVALON_WAITS_FOR_OWNER } from "./avalonWaitsForOwner.ts";
import { AVALON_HANDOVER_COPY, AVALON_HANDOVER_SWITCHES } from "./avalonTeam.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";

/** Settings → Company details → Changes: what changed in the company's setup, and putting it back. */
export const AVALON_COMPANY_CHANGES = {
  title: msg("Changes"),
  detail: msg("Who changed company details, people's access and services, and what it was before."),
  loading: msg("Loading changes"),
  loadFailed: msg("Couldn't load the changes"),
  none: msg("Nothing has changed yet."),
  older: msg("Show older"),
  undo: msg("Undo"),
  undoFailed: msg("Couldn't undo that."),
};

const LABELS: Readonly<Record<string, string>> = {
  "details.legal_name": msg("Legal name"),
  "details.trading_name": msg("Trading name"),
  "details.address": msg("Registered address"),
  "details.phone": msg("Phone number"),
  "details.started_on": msg("Company started on"),
  "details.country": msg("Country"),
  "details.time_zone": msg("Time zone"),
  "details.logo": msg("Logo"),
  "details.documents.colour": msg("Document colour"),
  "details.documents.second_colour": msg("Second document colour"),
  "details.documents.font": msg("Document font"),
  "details.documents.footer": msg("Document footer"),
  "time.days_off": msg("Days off each week"),
  "time.open": msg("Opening hours"),
  "money.currency": msg("Currency"),
  "money.year_starts": msg("Financial year starts in"),
  "tax.registered": msg("Registered for tax"),
  "tax.name": msg("Tax charged"),
  "tax.rate": msg("Usual tax rate, in percent"),
  "tax.prices_include": msg("Prices include tax"),
  "tax.number": msg("Tax number"),
  "tax.income_tax_number": msg("Income tax number"),
  "tax.place_of_supply": msg("State you sell from"),
  "tax.usual_code": msg("Usual service code"),
  "tax.export_undertaking": msg("Export undertaking"),
  "tax.export_undertaking_date": msg("Export undertaking filed on"),
  "tax.second": msg("Second tax"),
  "bank.account_name": msg("Bank account name"),
  "bank.account_number": msg("Bank account number"),
  "bank.code": msg("Bank code"),
  "bank.swift": msg("SWIFT code"),
  "bank.bank": msg("Bank"),
  "bank.branch": msg("Bank branch"),
  "bank.upi": msg("UPI ID"),
  "agents.answers_for_the_team": msg("Agent that answers for the team"),
  "agents.daily_limit.agents": msg("Daily limit for agents"),
  "agents.daily_limit.tasks": msg("Daily limit for tasks"),
  "agents.daily_limit.teammates": msg("Daily limit for each teammate"),
  "agents.company_memory": msg("Shared company memory"),
};

const EVERYONE = msg("Every teammate");
const NOT_SET = msg("Not set");
const OPEN_TO: Readonly<Record<string, string>> = {
  everyone: msg("Owners and teammates"),
  owners: msg("Owners only"),
};
const KIND: Readonly<Record<string, string>> = { owner: msg("Owner"), member: msg("Teammate") };

type Value = AvalonCompanyLine["was"];
const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

/** One value in words, where the file has a word of its own for it. */
const valueText = (at: string, value: Value, m: M): string => {
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0))
    return m(NOT_SET);
  if (typeof value === "boolean") return value ? m(msg("On")) : m(msg("Off"));
  if (at === "time.open" && Array.isArray(value)) return value.join(" – ");
  if (Array.isArray(value)) return value.map(capital).join(", ");
  const text = String(value);
  if (at === "details.country") return avalonCountryName(text);
  if (at === "money.year_starts") return capital(text);
  if (at.startsWith("agents.daily_limit.") && text === "none") return m(msg("No limit"));
  const worded = at === "people.*.kind" ? KIND[text] : OPEN_TO[text];
  return at !== "people.*.kind" && at !== "services.*.open_to"
    ? text
    : worded === undefined
      ? text
      : m(worded);
};

/** What someone was given or lost, which was never "set" to anything. */
const givenText = (line: AvalonCompanyLine, m: M): string => {
  const { at, names } = line;
  const value = String(line.now ?? line.was ?? "");
  if (at === "people.*.holds") {
    const held = AVALON_HANDOVER_SWITCHES.find(({ thing }) => thing === value);
    return held === undefined ? capital(value) : m(held.label);
  }
  if (at === "people.*.mailboxes") return m(AVALON_HANDOVER_COPY.mailbox(value));
  if (at.startsWith("kept_apart.")) return m(msg`Can't message ${{ name: names[1] ?? "" }}`);
  if (at === "time.holidays.*") return `${names[0]} · ${value}`;
  // A role in a Space.
  return `${names.at(-1)} · ${capital(value)}`;
};

export interface AvalonCompanyChangeLine {
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

const lineOf = (line: AvalonCompanyLine, index: number, m: M): AvalonCompanyChangeLine => {
  const { at, names, was, now } = line;
  const key = `${index}:${at}`;
  const label = LABELS[at];
  if (label !== undefined || at === "people.*.kind" || at === "services.*.open_to") {
    const joined = at === "people.*.kind" && was === undefined;
    const left = at === "people.*.kind" && now === undefined;
    return {
      key,
      label: label === undefined ? (names[0] ?? "") : m(label),
      text: joined
        ? m(msg("Joined the team"))
        : left
          ? m(msg("Left the team"))
          : `${valueText(at, was, m)} → ${valueText(at, now, m)}`,
    };
  }
  const about =
    at === "time.holidays.*"
      ? m(msg("Holidays"))
      : at.startsWith("everyone.")
        ? m(EVERYONE)
        : (names[0] ?? AVALON_COMPANY_FILE_PLACES.find((place) => place.at === at)?.label ?? at);
  const what = givenText(line, m);
  return {
    key,
    label: about,
    text:
      was === undefined
        ? m(msg`Added: ${{ what }}`)
        : now === undefined
          ? m(msg`Removed: ${{ what }}`)
          : `${String(was)} → ${String(now)}`,
  };
};

export interface AvalonCompanyChangeRow {
  readonly number: number;
  readonly title: string;
  readonly time: string;
  readonly lines: ReadonlyArray<AvalonCompanyChangeLine>;
  readonly canUndo: boolean;
}

/** One entry as its row reads: who, when, and each value old beside new. */
export const avalonCompanyChangeRow = (
  entry: AvalonCompanyEntry,
  now: Date,
  m: M,
): AvalonCompanyChangeRow => {
  const { by, asked } = entry;
  const title =
    entry.kind === "first"
      ? m(msg("How it was when this list began"))
      : entry.kind === "outside"
        ? m(msg("Changed without a record of who"))
        : by === undefined
          ? m(msg("Changed by Avalon Flow"))
          : entry.undo === true
            ? m(msg`${{ by }} undid a change`)
            : asked === undefined
              ? m(msg`Changed by ${{ by }}`)
              : m(msg`Asked for by ${{ asked }}, approved by ${{ by }}`);
  return {
    number: entry.number,
    title,
    // oxlint-disable-next-line effecttsgo/global-date -- the shared clock-and-day label takes a Date.
    time: formatAvalonTime(new Date(entry.at), now),
    lines: entry.lines.map((line, index) => lineOf(line, index, m)),
    canUndo: entry.canUndo,
  };
};

/** What an Undo did, said once it is done. */
export const avalonCompanyUndoneText = (
  { undone, left, waiting }: AvalonCompanyUndone,
  m: M,
): string =>
  waiting > 0
    ? m(AVALON_WAITS_FOR_OWNER)
    : undone === 0
      ? m(msg("That changed again since, so it stays as it is now."))
      : left > 0
        ? m(msg("Undone, except what changed again since."))
        : m(msg("Undone."));
