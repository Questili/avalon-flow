import type { KinListDefinition, KinRecordState } from "@t3tools/contracts";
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

const KIN_BILL_TO_COPY = {
  billToName: msg("Bill to"),
  billToAddress: msg("Billing address"),
  billToTaxNumber: msg("Their tax number"),
  billToPlace: msg("Their place of supply"),
  billToEmail: msg("Their email"),
};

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
  receipts: {
    reference: msg("Payment reference"),
    number: msg("Receipt number"),
    towards: msg({ context: "list field: what a payment received was for" })`Towards`,
    mode: msg({ context: "list field: how a payment was received" })`Mode`,
    invoice: msg("Invoice"),
    payment: msg({ context: "list field: the payment a receipt is for" })`Payment`,
    file: msg("Receipt file"),
  },
  expenses: {
    vendor: msg("Vendor"),
    tax: msg("Tax paid"),
    paidWith: msg("Paid with"),
    paidBy: msg("Paid by"),
    receipt: msg({ context: "list field: an expense's receipt or bill" })`Receipt`,
    fundedBy: msg("Funded by"),
    reimbursement: msg("Reimbursement"),
    repaidOn: msg("Repaid on"),
  },
  invoices: {
    number: msg("Invoice number"),
    tax: msg({ context: "list field: tax on an invoice or quote" })`Tax`,
    file: msg("Invoice file"),
    ...KIN_BILL_TO_COPY,
  },
  quotes: {
    number: msg("Quote number"),
    tax: msg({ context: "list field: tax on an invoice or quote" })`Tax`,
    file: msg("Quote file"),
    ...KIN_BILL_TO_COPY,
  },
  dates: {
    form: msg({ context: "list field: the form a filing uses" })`Form`,
    period: msg({ context: "list field: the period a filing covers" })`Period`,
  },
  credit_notes: {
    number: msg("Credit note number"),
    invoice: msg("Invoice"),
    reason: msg("Reason"),
    file: msg("Credit note file"),
  },
};

const KIN_LIST_DUE_COPY: Readonly<Record<string, string | Msg>> = {
  work: msg({ context: "list column: when a task is due" })`Due`,
  projects: msg({ context: "list column: a project's target day" })`Target`,
  deals: msg({ context: "list column: when a deal is expected to close" })`Expected`,
};

// The templates' own days, as the server sets them when it makes each list.
export const KIN_LIST_DUE = msg({ context: "list field: when a bill is due" })`Due`;
const KIN_LIST_TEMPLATE_DUE_COPY: Readonly<Record<string, string | Msg>> = {
  expenses: KIN_LIST_DUE,
  invoices: KIN_LIST_DUE,
  receipts: KIN_LIST_DUE,
  dates: KIN_LIST_DUE,
  quotes: msg("Valid until"),
};
const KIN_LIST_DATE_COPY: Readonly<Record<string, string | Msg>> = {
  expenses: msg("Paid on"),
  invoices: msg({ context: "list field: the day an invoice was issued" })`Issued`,
  receipts: msg("Received on"),
  quotes: msg({ context: "list field: the day a quote or credit note is dated" })`Dated`,
  credit_notes: msg({ context: "list field: the day a quote or credit note is dated" })`Dated`,
};
export const KIN_LIST_DAY = msg({ context: "list field: an entry's day" })`Date`;

// Every status word Avalon Flow gives a list: the five plain ones, and each template's own.
const KIN_LIST_STATE_COPY: Readonly<Record<string, string | Msg>> = {
  Open: msg({ context: "status of a list entry" })`Open`,
  "Not started": msg({ context: "status of a list entry" })`Not started`,
  "In progress": msg({ context: "status of a list entry" })`In progress`,
  Waiting: msg({ context: "status of a list entry" })`Waiting`,
  Done: msg({ context: "status of a list entry" })`Done`,
  Dropped: msg({ context: "status of a list entry" })`Dropped`,
  "To pay": msg({ context: "status of a list entry" })`To pay`,
  Paid: msg({ context: "status of a list entry" })`Paid`,
  Void: msg({ context: "status of a list entry" })`Void`,
  Draft: msg({ context: "status of a list entry" })`Draft`,
  Issued: msg({ context: "status of a list entry" })`Issued`,
  Sent: msg({ context: "status of a list entry" })`Sent`,
  Accepted: msg({ context: "status of a list entry" })`Accepted`,
  Upcoming: msg({ context: "status of a list entry" })`Upcoming`,
  "With accountant": msg({ context: "status of a list entry" })`With accountant`,
  Filed: msg({ context: "status of a list entry" })`Filed`,
  "Not applicable": msg({ context: "status of a list entry" })`Not applicable`,
};
const KIN_LIST_TEMPLATE_STATES: Readonly<Record<string, Partial<Record<KinRecordState, string>>>> =
  {
    expenses: { open: "To pay", done: "Paid", dropped: "Void" },
    invoices: { open: "Draft", waiting: "Issued", done: "Paid", dropped: "Void" },
    receipts: { open: "Draft", waiting: "Issued", dropped: "Void" },
    quotes: { open: "Draft", waiting: "Sent", done: "Accepted", dropped: "Void" },
    credit_notes: { open: "Draft", waiting: "Issued", dropped: "Void" },
    dates: {
      open: "Upcoming",
      doing: "In progress",
      waiting: "With accountant",
      done: "Filed",
      dropped: "Not applicable",
    },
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

/** A day's column or row name in the reader's language when it is a template's own. */
export const kinListDateText = (def: Pick<KinListDefinition, "list">, said: string, resolve: M) =>
  inLanguage(
    said,
    [KIN_LIST_DATE_COPY[def.list], KIN_LIST_DAY].find(
      (copy) => copy !== undefined && mFallback(copy) === said,
    ),
    resolve,
  );

export const kinListDueText = (
  def: Pick<KinListDefinition, "list" | "builtIn">,
  said: string,
  resolve: M,
) =>
  def.builtIn
    ? kinListDueColumnText(def, said, resolve)
    : inLanguage(said, KIN_LIST_TEMPLATE_DUE_COPY[def.list], resolve);

/**
 * What a list calls a state, in the reader's language when it is Avalon Flow's word: the plain
 * one a list never renamed, or its template's own. A company's own word stays as it wrote it.
 */
export const kinListStateText = (
  def: (Pick<KinListDefinition, "stateLabels"> & { readonly list?: string }) | null,
  state: KinRecordState,
  said: string,
  resolve: M,
) => {
  const own = def?.stateLabels[state];
  const builtIn = own === undefined || own === KIN_LIST_TEMPLATE_STATES[def?.list ?? ""]?.[state];
  return builtIn ? inLanguage(said, KIN_LIST_STATE_COPY[said], resolve) : said;
};

/** The word an invoice's state line says once it is void, as `kinListStateText` reads it. */
export const kinListVoidText = (resolve: M) => resolve(KIN_LIST_STATE_COPY.Void!);
