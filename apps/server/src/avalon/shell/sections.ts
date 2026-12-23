import type { AvalonPulseSense } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

import type { SHARED_TOOLS } from "../lead/SharedTools.ts";
import type { PresetId } from "../work/registers.ts";
import type { ListName } from "../work/lists.ts";

export const DEALS_OFF = "Deals is turned off for this company.";

export type SectionId = "clients" | "deals" | "money" | "invoices" | "docs";

// A section a company switches off is closed on its people's routes: screens, Spaces and the
// coding-agent key read nothing from it and write nothing to it. Its own agents are not blocked by
// it, and neither are background work, cards already shown, or Undo.
export const SECTIONS = {
  tools: {
    avalon_chat_post: null,
    avalon_widget_upsert: null,
    avalon_ask: null,
    avalon_send: null,
    avalon_skip: null,
    avalon_react: null,
    message_withdraw: null,
    message_replace: null,
    avalon_chart: null,
    avalon_visual: null,
    avalon_ui: null,
    avalon_chat_read: null,
    avalon_chat_search: null,
    avalon_leads: null,
    agent_update: null,
    avalon_computer: null,
    avalon_why_read: null,
    avalon_place: null,
    people_read: null,
    people_update: null,
    away_set: null,
    avalon_hand_off: null,
    avalon_take_private: null,
    avalon_relay: null,
    memory_search: null,
    memory_read: null,
    memory_write: null,
    avalon_journal: null,
    memory_label: null,
    avalon_defer: null,
    avalon_schedule: null,
    avalon_schedule_control: null,
    avalon_cancel: null,
    avalon_github_review: null,
    avalon_github_comment: null,
    avalon_github_diff: null,
    avalon_github_read: null,
    avalon_github_review_ask: null,
    avalon_github_link: null,
    avalon_github_watch: null,
    records_query: null,
    record_get: null,
    touch_log: "clients",
    client_read: "clients",
    record_create: null,
    record_update: null,
    pulse_read: null,
    pulse_handle: null,
    pulse_nudge: null,
    record_assign: null,
    record_hand_back: null,
    record_comment: null,
    record_link: null,
    project_note: "clients",
    doc_create: null,
    doc_read: null,
    files_list: null,
    files_read: null,
    doc_edit: null,
    files_make_folder: null,
    files_rename: null,
    files_move: null,
    files_trash: null,
    files_restore: null,
    files_save: null,
    doc_rewrite: null,
    doc_move: null,
    doc_link: null,
    docs_search: null,
    doc_history: null,
    doc_restore: null,
    list_define: null,
    payment_record: "invoices",
    money_propose: "money",
    deal_stages: "deals",
    money_summary: "money",
    money_query: "money",
    money_in_check: "money",
    budget_set: "money",
    number_record: null,
    numbers_read: null,
    dates_query: null,
    company_profile: null,
    company_sections: null,
    handover: null,
    // A space is the person's own page; a part over a section that is off shows nothing.
    space_read: null,
    space_shape: null,
    space_catalogue: null,
    numbers_watch: null,
    statement_read: "money",
    statement_rows: "money",
    bills_add: "money",
    bills_list: "money",
    bill_set: "money",
    bill_recut: "money",
    bill_cut: "money",
    bill_read: "money",
    avalon_document: null,
    avalon_recipes: null,
    avalon_issue: null,
    avalon_recipe_undo: null,
    avalon_receipt: "money",
    avalon_connection_tools: null,
    avalon_connection_call: null,
    mail_rule: null,
    avalon_connection_offer: null,
    avalon_connection_note: null,
    avalon_connection_key: null,
    pipeline_read: "deals",
    web_page: null,
    orchestrator_capabilities: null,
    avalon_helpers: null,
    delegate_task: null,
    task_status: null,
    task_cancel: null,
    t3_workflow_stop: null,
    t3_background_wait: null,
    t3_thread_list: null,
    t3_thread_read: null,
    t3_thread_send: null,
    t3_thread_wait: null,
    t3_thread_interrupt: null,
    t3_pending_request: null,
    t3_environment_links: null,
    t3_environment_read: null,
    t3_project_list: null,
    t3_project_read: null,
    t3_project_create: null,
    t3_project_update: null,
    t3_project_delete: null,
    t3_project_clone: null,
    t3_worktree_handoff: null,
    t3_worktree_status: null,
    t3_worktree_list: null,
    link_pull_request: null,
    link_pull_requests: null,
    unlink_pull_request: null,
    unlink_pull_requests: null,
    list_thread_pull_requests: null,
    watch_pull_request: null,
    unwatch_pull_request: null,
    write_pull_request_guides: null,
    read_pull_request_guide: null,
    preview_status: null,
    preview_open: null,
    preview_dialog: null,
    preview_navigate: null,
    preview_resize: null,
    preview_set_appearance: null,
    preview_snapshot: null,
    preview_act: null,
    preview_evaluate: null,
    preview_wait_for: null,
    preview_recording_start: null,
    preview_recording_stop: null,
    t3_preview_list: null,
    t3_preview_close: null,
    device_list: null,
    device_open: null,
    device_screenshot: null,
    device_close: null,
    html_preview: null,
    html_render: null,
    t3_attachment_prepare_upload: null,
    t3_attachment_discard: null,
    t3_thread_send_attachments: null,
    request_secret: null,
    space_map: null,
    space_guide: null,
    space_draft: null,
    space_check: null,
    space_publish_ask: null,
    space_manage_ask: null,
    space_find: null,
    space_do: null,
    space_trigger: null,
  } satisfies Record<keyof typeof SHARED_TOOLS, SectionId | null>,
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
    // A project's contract renewal, which needs no deal (`AVALON_PROMISE_SENSES`).
    notice_due: null,
    bill_due: "money",
    bill_paid_seen: "money",
    bill_mail_skipped: "money",
  } satisfies Record<
    Exclude<AvalonPulseSense, "pr_open_long" | "pr_failing" | "pr_review_waiting" | "pr_ready">,
    SectionId | null
  >,
};

const section = (table: Readonly<Record<string, SectionId | null>>, id: string) =>
  Object.hasOwn(table, id) ? (table[id] ?? null) : null;

export const sectionOfTool = (toolName: string) => section(SECTIONS.tools, toolName);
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
  /** `avalon_registers.bank_register`: the bank's list is Money's whatever it is called. */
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

/** Avalon's own lists, and any paid over time, have their place already: none is a section. */
export const listSectionRefused = (row: SectionRegister) =>
  Object.hasOwn(SECTIONS.lists, row.id) || sectionOfRegister(row) !== null;

export const registerSectionColumns = (sql: SqlClient.SqlClient) =>
  sql`r.register_id AS id, json_extract(g.definition_json, '$.payments') AS payments,
    g.bank_register AS "bankRegister"`;

export const looksLikeRecordReference = (value: string, explicit = false) =>
  value.length > 0 && value.length <= 40 && !/[\r\n]/.test(value) && (explicit || /\d/.test(value));
