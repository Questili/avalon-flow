import type { KinPulseSense } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

import type { PresetId } from "../work/registers.ts";
import type { ListName } from "../work/lists.ts";

export const DEALS_OFF = "Deals is turned off for this company.";

export type SectionId = "clients" | "deals" | "money" | "invoices" | "docs";

// A section a company switches off is closed on its people's routes: screens, Spaces and the
// coding-agent key read nothing from it and write nothing to it. Its own agents are not blocked by
// it, and neither are background work, cards already shown, or Undo.
export const SECTIONS = {
  lists: {
    work: null,
    clients: "clients",
    contacts: "clients",
    projects: "clients",
    milestones: "clients",
    goals: null,
    deals: "deals",
    docs: null,
    expenses: "money",
    receipts: "money",
    dates: "money",
    bank_transactions: "money",
    subscriptions: "money",
    invoices: "invoices",
    quotes: "invoices",
  } satisfies Record<ListName | PresetId | "bank_transactions" | "subscriptions", SectionId | null>,
  keys: {
    W: null,
    C: "clients",
    CT: "clients",
    P: "clients",
    M: "clients",
    G: null,
    DL: "deals",
    D: null,
    EXP: "money",
    RCT: "money",
    DT: "money",
    BNK: "money",
    BTX: "money",
    BANK: "money",
    BKTX: "money",
    BK9: "money",
    INV: "invoices",
    QT: "invoices",
  } satisfies Record<string, SectionId | null>,
  senses: {
    task_late: null,
    task_due_soon: null,
    task_stalled: null,
    waiting_long: null,
    theirs_late: null,
    to_confirm: null,
    invoice_overdue: "invoices",
    quote_unanswered: "invoices",
    retainer_due: "invoices",
    renewal_due: "money",
    budget_over: "money",
    budget_near: "money",
    worker_failed: null,
    task_stuck: null,
    work_held: null,
    mail_gap: null,
    mail_sender_checks: null,
    client_quiet: "clients",
    client_cold: "clients",
    client_waiting_on_us: "clients",
    goal_behind: null,
    milestone_late: "clients",
    milestone_at_risk: "clients",
    project_no_plan: "clients",
    project_quiet: "clients",
    spec_changed: null,
    meeting_passed: null,
    meeting_soon: null,
    holder_removed: null,
    statement_missing: "money",
    bank_alerts_unreadable: "money",
    bank_sender_waiting: "money",
    payment_seen: "invoices",
    repaid_seen: "money",
    deal_no_next_step: "deals",
    deal_quiet: "deals",
    deal_date_passed: "deals",
    number_off: null,
    number_stale: null,
    // A list section's own facts: each carries its `list:<id>` section, whose switch silences it.
    entry_late: null,
    entry_check: null,
    sense_overflow: null,
    // A project's contract renewal, which needs no deal (`KIN_PROMISE_SENSES`).
    notice_due: null,
    bill_due: "money",
    bill_paid_seen: "money",
    bill_mail_skipped: "money",
  } satisfies Record<
    Exclude<KinPulseSense, "pr_open_long" | "pr_failing" | "pr_review_waiting" | "pr_ready">,
    SectionId | null
  >,
};

const section = (table: Readonly<Record<string, SectionId | null>>, id: string) =>
  Object.hasOwn(table, id) ? (table[id] ?? null) : null;

export const sectionOfList = (listId: string) => section(SECTIONS.lists, listId);
/**
 * The person's own place a list's rows need besides the company's section: Money's lists, and
 * Clients' directory of clients and contacts (`allSeeClients`). A search kind is a list's name.
 */
export const placeOfList = (listId: string) => {
  if (listId === "clients" || listId === "contacts") return "clients" as const;
  const of = sectionOfList(listId);
  return of === "money" || of === "invoices" ? ("money" as const) : undefined;
};
export const sectionOfKey = (recordKey: string) =>
  section(
    SECTIONS.keys,
    recordKey
      .trim()
      .toUpperCase()
      .match(/^([A-Z][A-Z0-9]{0,7})-[1-9]\d{0,8}$/)?.[1] ?? "",
  );
export const sectionOfSense = (senseId: string) => section(SECTIONS.senses, senseId);

type SectionRegister = {
  readonly id: string;
  readonly payments: number | null;
  /** `kin_registers.bank_register`: the bank's list is Money's whatever it is called. */
  readonly bankRegister: number | null;
};

export const sectionOfRegister = ({
  id,
  payments,
  bankRegister,
}: SectionRegister): SectionId | null => {
  if (id === "invoices" || id === "quotes") return "invoices";
  if (id === "payments" || id === "bank_transactions" || payments === 1 || bankRegister === 1)
    return "money";
  if (id === "dates" || id === "subscriptions") return null;
  return sectionOfList(id);
};

/** Kin's own lists, and any paid over time, have their place already: none is a section. */
export const listSectionRefused = (row: SectionRegister) =>
  Object.hasOwn(SECTIONS.lists, row.id) || sectionOfRegister(row) !== null;

export const registerSectionColumns = (sql: SqlClient.SqlClient) =>
  sql`r.register_id AS id, json_extract(g.definition_json, '$.payments') AS payments,
    g.bank_register AS "bankRegister"`;

export const looksLikeRecordReference = (value: string, explicit = false) =>
  value.length > 0 && value.length <= 40 && !/[\r\n]/.test(value) && (explicit || /\d/.test(value));
