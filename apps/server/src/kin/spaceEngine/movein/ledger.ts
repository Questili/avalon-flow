import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * How a column that stays names an old record: by its id alone, as `word:id`, or inside text or JSON
 * left as written (what an old id is now is kept, `movedRecord`). `own` is an id of the app's own.
 */
type Names = "id" | "word:id" | "inside" | "own";
export type Verdict =
  /** Its rows become records, or part of one. `kept`: columns no Space holds, kept word for word. */
  | {
      readonly is: "moves";
      readonly carried: ReadonlyArray<string>;
      readonly kept: ReadonlyArray<string>;
    }
  /** Only the old screens used it. Kept word for word, and read by nothing. */
  | { readonly is: "ended" }
  /** Built from the other tables. */
  | { readonly is: "index" }
  /** The app's own, untouched but for the columns that name a moved record. */
  | { readonly is: "stays"; readonly names?: Readonly<Record<string, Names>> };

const words = (text: string) => text.split(/\s+/).filter((one) => one !== "");
const moves = (carried: string, kept: string): Verdict => ({
  is: "moves",
  carried: words(carried),
  kept: words(kept),
});
const each = (text: string, verdict: Verdict) =>
  Object.fromEntries(words(text).map((name) => [name, verdict]));

/**
 * What the one-time move does with every table of Avalon Flow. The move refuses to start, and the
 * test fails, when the database has a table or a moving column that is not named here.
 */
export const LEDGER: Readonly<Record<string, Verdict>> = {
  kin_records: moves(
    `org_id record_id register_id key title state waiting_on_kind waiting_on_id owner_kind owner_id
     party_id project_id side category due_at due_all_day date_at date_all_day end_at amount_minor
     currency repeat_json sensitive confirmed notes fields_json rev created_by_kind created_by_id
     assigned_by_person_id origin_key created_at updated_at closed_at repo team_shared
     marked_by_person_id asked_by_person_id steps_json urgent`,
    `source_chat_id source_message_id assigned_at request_hash title_by notes_by
     assigned_by_agent_id handed_back_kind handed_back_id handed_back_at outside_cleared_seq
     scope_id`,
  ),
  kin_record_changes: moves(
    "seq org_id record_id rev at actor_kind actor_id via kind fields_json",
    "wakeup_id chat_id asked_by_person_id coding_agent_key",
  ),
  kin_record_links: moves("org_id record_id kind target label", "relation chat_id created_at"),
  kin_record_payments: moves(
    `org_id payment_id record_id amount_minor currency paid_on note origin_key created_at
     created_by_kind created_by_id voided_at withheld received_minor received_currency rate`,
    "",
  ),
  kin_record_comments: moves(
    `org_id comment_id record_id seq author_kind author_id body files_json request_hash created_at
     removed_at removed_by_kind removed_by_id`,
    "asked_by_person_id coding_agent_key outside_source",
  ),
  kin_record_comment_files: moves("org_id attachment_id comment_id", ""),
  kin_client_touches: moves(
    `org_id touch_id party_id at kind person_id note logged_by_kind logged_by_id created_at
     removed_at`,
    "origin_key",
  ),
  kin_registers: moves(
    "org_id register_id name definition_json built_in bank_register next_number",
    "key_prefix created_at archived_at rev",
  ),
  kin_issued_numbers: moves(
    "org_id register_id seq number record_id",
    "series issued_at issued_by_kind issued_by_id tax_by_customer",
  ),
  kin_number_series: moves("org_id register_id last_seq", "series"),
  kin_number_values: moves(
    "org_id record_id as_of seq value person_id agent_id source created_at",
    "recorder_name write_key request_hash",
  ),
  kin_money_budgets: moves(
    "org_id budget_id category project_id currency limit_minor set_by_kind set_by_id set_at",
    "",
  ),

  ...each(
    `kin_amount_notices kin_chat_promises kin_company_shell kin_doc_job_figures
     kin_import_runs kin_list_proposals kin_looks kin_money_budget_receipts kin_money_entries
     kin_money_payments kin_money_sequences kin_process_date_candidates kin_process_date_decisions
     kin_process_runs kin_process_versions kin_receipt_proposals kin_recommendations kin_record_cursors
     kin_register_change_heads kin_routine_folds kin_social_groups kin_social_posts kin_space_bars
     kin_space_editor_versions kin_space_editors kin_space_processes kin_space_shapes
     kin_watch_looks kin_watches`,
    { is: "ended" },
  ),
  ...each(
    `kin_search kin_search_config kin_search_content kin_search_data kin_search_docsize
     kin_search_idx kin_search_rows`,
    { is: "index" },
  ),

  kin_arrivals: { is: "stays", names: { refs_json: "inside" } },
  kin_asks: { is: "stays", names: { about_json: "inside" } },
  kin_bank_alerts: { is: "stays", names: { record_id: "id" } },
  kin_bank_statement_entries: {
    is: "stays",
    names: {
      bank_record_id: "id",
      target_record_id: "id",
      payment_id: "id",
      prior_json: "inside",
      after_json: "inside",
    },
  },
  kin_bank_statements: { is: "stays", names: { review_json: "inside" } },
  kin_bill_reads: { is: "stays", names: { record_id: "id" } },
  kin_blob_refs: { is: "stays", names: { ref_key: "inside" } },
  kin_card_plans: { is: "stays", names: { plan_json: "inside" } },
  kin_chat_pins: { is: "stays", names: { record_id: "id" } },
  kin_chats: { is: "stays", names: { task_record_id: "id", team_id: "word:id" } },
  kin_connection_asks: {
    is: "stays",
    names: { entry_record_id: "id", payload_json: "inside", result_json: "inside" },
  },
  kin_doc_files: { is: "stays", names: { record_id: "id" } },
  // A job's own name: `typed-invoice:<id>`, `recipe:<recipe>:<id>`. Its figures and pages go by it.
  kin_doc_jobs: {
    is: "stays",
    names: { entry_record_id: "id", worker_id: "inside", doc_origin: "inside" },
  },
  kin_doc_versions: { is: "stays", names: { record_id: "id", origin_key: "inside" } },
  kin_events: { is: "stays", names: { json: "inside", dedupe_key: "inside" } },
  kin_file_changes: { is: "stays", names: { source_key: "inside" } },
  kin_files: { is: "stays", names: { record_id: "id", role: "word:id", source_key: "word:id" } },
  kin_files_trash_kept: { is: "stays", names: { record_id: "id" } },
  // Reminders and check-ins go on writing these: `quiet.ts` marks in `kin_pulse_told`.
  kin_holds: { is: "stays", names: { record_id: "id" } },
  kin_pulse_facts: {
    is: "stays",
    names: { fact_key: "inside", subject_record_id: "id", scope_json: "inside" },
  },
  kin_pulse_nudges: { is: "stays", names: { fact_key: "inside" } },
  kin_pulse_seeds: { is: "stays", names: { seed: "inside" } },
  kin_pulse_snoozes: { is: "stays", names: { fact_key: "inside" } },
  kin_pulse_told: { is: "stays", names: { fact_key: "inside" } },
  kin_held_posts: { is: "stays", names: { kind: "inside", body: "inside" } },
  kin_kept_file_readers: { is: "stays", names: { task_record_id: "id", team_id: "word:id" } },
  kin_messages: { is: "stays", names: { client_message_id: "inside", refs_json: "inside" } },
  kin_picture_images: { is: "stays", names: { record_id: "id" } },
  kin_push_about: { is: "stays", names: { ref: "inside", key: "inside" } },
  // Its keys, which open what they name.
  kin_questions: { is: "stays", names: { about: "inside" } },
  kin_scopes: { is: "stays", names: { ref_id: "id" } },
  kin_shadow_entries: { is: "stays", names: { entry_id: "own" } },
  kin_docs: {
    is: "stays",
    names: {
      record_id: "own",
      // The job a page was made by, so the next page of it is its next version.
      origin_key: "inside",
      party_id: "id",
      project_id: "id",
      notes: "inside",
      fields_json: "inside",
    },
  },
  kin_doc_links: { is: "stays", names: { record_id: "own", target: "id" } },
  kin_doc_changes: { is: "stays", names: { record_id: "own", fields_json: "inside" } },
  kin_doc_comments: { is: "stays", names: { record_id: "own", body: "inside" } },
  kin_doc_looks: { is: "stays", names: { record_id: "own" } },
  ...each("kin_doc_comment_files kin_doc_sequences", { is: "stays" }),
  ...each(
    `kin_doc_search kin_doc_search_config kin_doc_search_content kin_doc_search_data
     kin_doc_search_docsize kin_doc_search_idx kin_doc_search_rows`,
    { is: "index" },
  ),
  kin_turn_figures: { is: "stays", names: { embed_json: "inside" } },
  kin_event_outside: { is: "stays", names: { event_id: "inside" } },
  kin_widgets: { is: "stays", names: { state_json: "inside" } },
  kin_workers: { is: "stays", names: { project_id: "own" } },
  ...each(
    `kin_agent_defaults kin_agent_instructions kin_agent_threads kin_agents
     kin_approver_key_confirmations kin_approver_keys kin_audit kin_auth_key_repairs
     kin_auth_paired_sessions kin_auth_pairing_link_makers kin_auth_session_keys kin_bank_senders
     kin_bill_mail kin_bill_requests kin_bill_sender_mail kin_bill_senders kin_budget
     kin_budget_charges kin_budget_limits kin_cache_parts kin_chat_levels kin_chat_members
     kin_client_builds kin_company_profile kin_company_settings kin_connection_calls
     kin_connection_cursors kin_connection_tools kin_connection_turn_spend kin_connections
     kin_cursor kin_deferral_runs kin_discussions kin_dream_charges kin_dream_runs
     kin_executions kin_file_copies kin_file_plans kin_floor_grants
     kin_floor_notices kin_floor_runs kin_gate_hits kin_github_agent_pulls kin_github_branch_guards
     kin_github_handled kin_github_owner_uses kin_github_repo_prefs kin_github_watch kin_grants
     kin_handoffs kin_handovers kin_helper_batches kin_helpers kin_host_status kin_kept_files
     kin_key_pushes kin_lead_access kin_lead_deliveries kin_lead_tool_calls kin_leads
     kin_mail_rule_runs kin_mail_rules kin_memory_chunks kin_memory_heads kin_memory_labels
     kin_memory_reads kin_memory_shared_writes kin_memory_slot_versions kin_memory_slots
     kin_message_attachments kin_message_names kin_message_outside_media kin_offline_skips
     kin_operations kin_org_state kin_orgs kin_outside_reads kin_pending_actions kin_people
     kin_people_invites kin_picture_counts kin_picture_settings kin_ping_deliveries
     kin_ping_escalations kin_ping_items kin_ping_ledger kin_pr_review_posts kin_private_events
     kin_private_turns kin_profile_changes kin_provider_plan_notices kin_pull_requests
     kin_push_devices kin_push_outcomes kin_push_rings kin_push_sent kin_quality_events
     kin_reach_limits kin_reaction_wakes kin_reactions kin_read_state
     kin_recipe_defaults kin_recipe_label_baselines kin_recipe_labels kin_recovery_codes
     kin_reference_rate_status kin_reference_rates kin_retirement_holds kin_routine_preferences
     kin_scheduled_admissions kin_scheduled_control kin_scheduled_memory kin_scheduled_results
     kin_scheduled_tasks kin_schedules kin_scope_members kin_secret_allow kin_session_bindings kin_session_seen
     kin_sql_migrations kin_statement_password_budget kin_statement_passwords
     kin_task_charges kin_tasks_keys kin_team_agents kin_team_memory kin_team_seqs kin_trigger_fires
     kin_trigger_inbox kin_trigger_settings kin_triggers kin_trouble_agents kin_troubles
     kin_visual_hosts kin_visual_outside kin_visual_seal kin_waiting kin_wakeup_outside_reads
     kin_wakeup_sensitive_reads kin_wakeups kin_worker_attempts kin_worker_charges
     kin_worker_network`,
    { is: "stays" },
  ),
};

/** An access scope's own name (`project:<id>`): it is compared, never read as a record. */
export const SCOPE_NAME = "scope_id";

/** Column names that say they point at a record, so a table that stays must say what they hold. */
const LOOKS_LIKE_A_RECORD =
  /(^|_)(record|party|entry|payment|touch|invoice|budget)_id$|^(ref_id|refs_json|subject_ref)$/;

export type OldTable = { readonly name: string; readonly columns: ReadonlyArray<string> };

/** Every table of the app but the Spaces' own, as this database has them. */
export const oldTables = Effect.fn("SpaceMovein.oldTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string; column: string }>`SELECT m.name, p.name AS "column"
    FROM sqlite_schema m, pragma_table_xinfo(m.name) p
    WHERE m.type = 'table' AND m.name GLOB 'kin_*' AND m.name NOT GLOB 'kin_engine_*'
      AND m.name NOT GLOB 'kin_k_*' AND p.hidden <> 1
    ORDER BY m.name, p.cid`;
  return [...Map.groupBy(rows, (row) => row.name)].map(([name, columns]): OldTable => ({
    name,
    columns: columns.map((one) => one.column),
  }));
});

/** What this database holds that the ledger doesn't name, and what the ledger names that isn't there. */
export const unnamed = (tables: ReadonlyArray<OldTable>): ReadonlyArray<string> =>
  tables.flatMap(({ name, columns }) => {
    const verdict = LEDGER[name];
    if (verdict === undefined) return [`The table ${name} has no verdict.`];
    if (verdict.is === "moves") {
      const named = [...verdict.carried, ...verdict.kept];
      return [
        ...columns
          .filter((one) => !named.includes(one))
          .map((one) => `${name}.${one} has no verdict.`),
        ...named
          .filter((one) => !columns.includes(one))
          .map((one) => `${name}.${one} is named but isn't in the table.`),
      ];
    }
    if (verdict.is !== "stays") return [];
    const names = Object.keys(verdict.names ?? {});
    return [
      ...columns
        .filter((one) => LOOKS_LIKE_A_RECORD.test(one) && !names.includes(one))
        .map((one) => `${name}.${one} looks like it names a record; say what it holds.`),
      ...names
        .filter((one) => !columns.includes(one))
        .map((one) => `${name}.${one} is named but isn't in the table.`),
    ];
  });

/** The tables whose every row is kept word for word. */
export const keptTables = (tables: ReadonlyArray<OldTable>) =>
  tables.filter(({ name }) => {
    const verdict = LEDGER[name];
    return verdict?.is === "moves" || verdict?.is === "ended";
  });
