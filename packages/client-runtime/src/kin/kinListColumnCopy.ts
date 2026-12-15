import type { KinListDefinition } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M, Msg } from "gt-i18n";

// The server keeps these names in English in `@t3tools/contracts` (agents read them too); these are
// the same words for people to read in their language. `kinLists.test.ts` keeps the two in step.
const KIN_LIST_TITLE_COPY: Readonly<Record<string, string>> = {
  work: msg("Task"),
  clients: msg("Client"),
  contacts: msg("Contact"),
  projects: msg("Project"),
  milestones: msg("Milestone"),
  goals: msg("Goal"),
  deals: msg("Deal"),
  docs: msg("Doc"),
  invoices: msg("Invoice"),
  expenses: msg("Expense"),
  receipts: msg("Receipt"),
  quotes: msg("Quote"),
  dates: msg("Date"),
  credit_notes: msg("Credit note"),
};
const KIN_LIST_TITLE_FALLBACKS: ReadonlyArray<string> = [msg("Bank transaction"), msg("Entry")];

const KIN_LIST_FIELD_COPY: Readonly<Record<string, Readonly<Record<string, string | Msg>>>> = {
  work: {
    milestone: msg("Milestone"),
    size: msg("Size"),
    attendees: msg("Attendees"),
    where: msg({ context: "list column: where a meeting happens" })`Where`,
    from: msg("Where it was promised"),
    alsoOn: msg({ context: "list column: who else is on a task" })`With`,
    promisedTo: msg("Promised to"),
  },
  projects: {
    repos: msg("Repos"),
    billing: msg({ context: "list column: how a project is billed" })`Billing`,
    value: msg("Value"),
    billableHours: msg("Billable hours"),
    hourlyRate: msg("Hourly rate"),
    hourlyCap: msg("Project cap"),
    agreedTotal: msg("Agreed total"),
    startsOn: msg({ context: "list column: the day a project starts" })`Starts`,
    renewsOn: msg("Renews on"),
    noticeDays: msg("Notice days"),
    members: msg("People"),
    audience: msg("Audience"),
  },
  clients: {
    terms: msg({ context: "list column: payment terms" })`Terms`,
    address: msg("Billing address"),
    gstin: msg("Tax number"),
    accountsForTax: msg("Accounts for the tax themselves"),
    placeOfSupply: msg("Place of supply"),
    source: msg("Came from"),
    tags: msg("Tags"),
    nickname: msg("Nickname"),
  },
  contacts: {
    role: msg("Role"),
    email: msg("Email"),
    phone: msg("Phone"),
    tags: msg("Tags"),
    billing: msg("Gets invoices"),
  },
  goals: {
    measure: msg({ context: "list column: what a goal measures" })`Measures`,
    target: msg({ context: "list column: a goal's target figure" })`Target`,
    current: msg("Now at"),
    unit: msg({ context: "list column: what a goal counts, its unit" })`Counts`,
    startsOn: msg({ context: "list column: the day a goal starts counting" })`From`,
  },
  deals: {
    stage: msg("Stage"),
    value: msg("Value"),
    source: msg("Came from"),
    lostReason: msg("Lost reason"),
    concerns: msg("Concerns"),
  },
  receipts: { reference: msg("Payment reference") },
};

const KIN_LIST_DUE_COPY: Readonly<Record<string, string | Msg>> = {
  work: msg({ context: "list column: when a task is due" })`Due`,
  projects: msg({ context: "list column: a project's target day" })`Target`,
  deals: msg({ context: "list column: when a deal is expected to close" })`Expected`,
};

/** `said` in the reader's language when it is the built-in English for that column, else as is. */
const inLanguage = (said: string, copy: string | Msg | undefined, resolve: M) =>
  copy !== undefined && mFallback(copy) === said ? resolve(copy) : said;

export const kinListTitleColumnText = (said: string, list: string, resolve: M) =>
  inLanguage(
    said,
    [KIN_LIST_TITLE_COPY[list], ...KIN_LIST_TITLE_FALLBACKS].find((copy) => copy === said),
    resolve,
  );

export const kinListFieldColumnText = (said: string, list: string, key: string, resolve: M) =>
  inLanguage(said, KIN_LIST_FIELD_COPY[list]?.[key], resolve);

export const kinListDueColumnText = (
  def: Pick<KinListDefinition, "list" | "builtIn">,
  said: string,
  resolve: M,
) => (def.builtIn ? inLanguage(said, KIN_LIST_DUE_COPY[def.list], resolve) : said);
