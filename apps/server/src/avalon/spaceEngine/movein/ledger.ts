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
  avalon_records: moves(
    `org_id record_id register_id key title state waiting_on_kind waiting_on_id owner_kind owner_id
     party_id project_id side category due_at due_all_day date_at date_all_day end_at amount_minor
     currency repeat_json sensitive confirmed notes fields_json rev created_by_kind created_by_id
     assigned_by_person_id origin_key created_at updated_at closed_at repo team_shared
     marked_by_person_id asked_by_person_id steps_json urgent`,
    `source_chat_id source_message_id assigned_at request_hash title_by notes_by
     assigned_by_agent_id handed_back_kind handed_back_id handed_back_at outside_cleared_seq
     scope_id`,
  ),
  avalon_record_changes: moves(
    "seq org_id record_id rev at actor_kind actor_id via kind fields_json",
    "wakeup_id chat_id asked_by_person_id coding_agent_key",
  ),
  avalon_record_links: moves("org_id record_id kind target label", "relation chat_id created_at"),
  avalon_record_payments: moves(
    `org_id payment_id record_id amount_minor currency paid_on note origin_key created_at
     created_by_kind created_by_id voided_at withheld received_minor received_currency rate`,
    "",
  ),
  avalon_record_comments: moves(
    `org_id comment_id record_id seq author_kind author_id body files_json request_hash created_at
     removed_at removed_by_kind removed_by_id`,
    "asked_by_person_id coding_agent_key outside_source",
  ),
  avalon_record_comment_files: moves("org_id attachment_id comment_id", ""),
  avalon_client_touches: moves(
    `org_id touch_id party_id at kind person_id note logged_by_kind logged_by_id created_at
     removed_at`,
    "origin_key",
  ),
  avalon_registers: moves(
    "org_id register_id name definition_json built_in bank_register next_number",
    "key_prefix created_at archived_at rev",
  ),
  avalon_issued_numbers: moves(
    "org_id register_id seq number record_id",
    "series issued_at issued_by_kind issued_by_id tax_by_customer",
  ),
  avalon_number_series: moves("org_id register_id last_seq", "series"),
  avalon_number_values: moves(
    "org_id record_id as_of seq value person_id agent_id source created_at",
    "recorder_name write_key request_hash",
  ),
  avalon_money_budgets: moves(
    "org_id budget_id category project_id currency limit_minor set_by_kind set_by_id set_at",
    "",
  ),

  ...each(
    `avalon_amount_notices avalon_chat_promises avalon_company_shell avalon_doc_job_figures
     avalon_import_runs avalon_list_proposals avalon_looks avalon_money_budget_receipts avalon_money_entries
     avalon_money_payments avalon_money_sequences avalon_process_date_candidates avalon_process_date_decisions
     avalon_process_runs avalon_process_versions avalon_receipt_proposals avalon_recommendations avalon_record_cursors
     avalon_register_change_heads avalon_routine_folds avalon_social_groups avalon_social_posts avalon_space_bars
     avalon_space_editor_versions avalon_space_editors avalon_space_processes avalon_space_shapes
     avalon_watch_looks avalon_watches`,
    { is: "ended" },
  ),
  ...each(
    `avalon_search avalon_search_config avalon_search_content avalon_search_data avalon_search_docsize
     avalon_search_idx avalon_search_rows`,
    { is: "index" },
  ),

  avalon_arrivals: { is: "stays", names: { refs_json: "inside" } },
  avalon_asks: { is: "stays", names: { about_json: "inside" } },
  avalon_bank_alerts: { is: "stays", names: { record_id: "id" } },
  avalon_bank_statement_entries: {
    is: "stays",
    names: {
      bank_record_id: "id",
      target_record_id: "id",
      payment_id: "id",
      prior_json: "inside",
      after_json: "inside",
    },
  },
  avalon_bank_statements: { is: "stays", names: { review_json: "inside" } },
  avalon_bill_reads: { is: "stays", names: { record_id: "id" } },
  avalon_blob_refs: { is: "stays", names: { ref_key: "inside" } },
  avalon_card_plans: { is: "stays", names: { plan_json: "inside" } },
  avalon_chat_pins: { is: "stays", names: { record_id: "id" } },
  avalon_chats: { is: "stays", names: { task_record_id: "id", team_id: "word:id" } },
  avalon_connection_asks: {
    is: "stays",
    names: { entry_record_id: "id", payload_json: "inside", result_json: "inside" },
  },
  avalon_doc_files: { is: "stays", names: { record_id: "id" } },
  // A job's own name: `typed-invoice:<id>`, `recipe:<recipe>:<id>`. Its figures and pages go by it.
  avalon_doc_jobs: {
    is: "stays",
    names: { entry_record_id: "id", worker_id: "inside", doc_origin: "inside" },
  },
  avalon_doc_versions: { is: "stays", names: { record_id: "id", origin_key: "inside" } },
  avalon_events: { is: "stays", names: { json: "inside", dedupe_key: "inside" } },
  avalon_file_changes: { is: "stays", names: { source_key: "inside" } },
  avalon_files: { is: "stays", names: { record_id: "id", role: "word:id", source_key: "word:id" } },
  avalon_files_trash_kept: { is: "stays", names: { record_id: "id" } },
  // Reminders and check-ins go on writing these: `quiet.ts` marks in `avalon_pulse_told`.
  avalon_holds: { is: "stays", names: { record_id: "id" } },
  avalon_pulse_facts: {
    is: "stays",
    names: { fact_key: "inside", subject_record_id: "id", scope_json: "inside" },
  },
  avalon_pulse_nudges: { is: "stays", names: { fact_key: "inside" } },
  avalon_pulse_seeds: { is: "stays", names: { seed: "inside" } },
  avalon_pulse_snoozes: { is: "stays", names: { fact_key: "inside" } },
  avalon_pulse_told: { is: "stays", names: { fact_key: "inside" } },
  avalon_held_posts: { is: "stays", names: { kind: "inside", body: "inside" } },
  avalon_kept_file_readers: { is: "stays", names: { task_record_id: "id", team_id: "word:id" } },
  avalon_messages: { is: "stays", names: { client_message_id: "inside", refs_json: "inside" } },
  avalon_picture_images: { is: "stays", names: { record_id: "id" } },
  avalon_push_about: { is: "stays", names: { ref: "inside", key: "inside" } },
  // Its keys, which open what they name.
  avalon_questions: { is: "stays", names: { about: "inside" } },
  avalon_scopes: { is: "stays", names: { ref_id: "id" } },
  avalon_shadow_entries: { is: "stays", names: { entry_id: "own" } },
  avalon_docs: {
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
  avalon_doc_links: { is: "stays", names: { record_id: "own", target: "id" } },
  avalon_doc_changes: { is: "stays", names: { record_id: "own", fields_json: "inside" } },
  avalon_doc_comments: { is: "stays", names: { record_id: "own", body: "inside" } },
  avalon_doc_looks: { is: "stays", names: { record_id: "own" } },
  ...each("avalon_doc_comment_files avalon_doc_sequences", { is: "stays" }),
  ...each(
    `avalon_doc_search avalon_doc_search_config avalon_doc_search_content avalon_doc_search_data
     avalon_doc_search_docsize avalon_doc_search_idx avalon_doc_search_rows`,
    { is: "index" },
  ),
  avalon_turn_figures: { is: "stays", names: { embed_json: "inside" } },
  avalon_event_outside: { is: "stays", names: { event_id: "inside" } },
  avalon_widgets: { is: "stays", names: { state_json: "inside" } },
  avalon_workers: { is: "stays", names: { project_id: "own" } },
  ...each(
    `avalon_agent_defaults avalon_agent_instructions avalon_agent_threads avalon_agents
     avalon_approver_key_confirmations avalon_approver_keys avalon_audit avalon_auth_key_repairs
     avalon_auth_paired_sessions avalon_auth_pairing_link_makers avalon_auth_session_keys avalon_bank_senders
     avalon_bill_mail avalon_bill_requests avalon_bill_sender_mail avalon_bill_senders avalon_budget
     avalon_budget_charges avalon_budget_limits avalon_cache_parts avalon_chat_levels avalon_chat_members
     avalon_client_builds avalon_company_profile avalon_company_settings avalon_connection_calls
     avalon_connection_cursors avalon_connection_tools avalon_connection_turn_spend avalon_connections
     avalon_cursor avalon_deferral_runs avalon_discussions avalon_dream_charges avalon_dream_runs
     avalon_executions avalon_file_copies avalon_file_plans avalon_floor_grants
     avalon_floor_notices avalon_floor_runs avalon_gate_hits avalon_github_agent_pulls avalon_github_branch_guards
     avalon_github_handled avalon_github_owner_uses avalon_github_repo_prefs avalon_github_watch avalon_grants
     avalon_handoffs avalon_handovers avalon_helper_batches avalon_helpers avalon_host_status avalon_kept_files
     avalon_key_pushes avalon_lead_access avalon_lead_deliveries avalon_lead_tool_calls avalon_leads
     avalon_mail_rule_runs avalon_mail_rules avalon_memory_chunks avalon_memory_heads avalon_memory_labels
     avalon_memory_reads avalon_memory_shared_writes avalon_memory_slot_versions avalon_memory_slots
     avalon_message_attachments avalon_message_names avalon_message_outside_media avalon_offline_skips
     avalon_operations avalon_org_state avalon_orgs avalon_outside_reads avalon_pending_actions avalon_people
     avalon_people_invites avalon_picture_counts avalon_picture_settings avalon_ping_deliveries
     avalon_ping_escalations avalon_ping_items avalon_ping_ledger avalon_pr_review_posts avalon_private_events
     avalon_private_turns avalon_profile_changes avalon_provider_plan_notices avalon_pull_requests
     avalon_push_devices avalon_push_outcomes avalon_push_rings avalon_push_sent avalon_quality_events
     avalon_reach_limits avalon_reaction_wakes avalon_reactions avalon_read_state
     avalon_recipe_defaults avalon_recipe_label_baselines avalon_recipe_labels avalon_recovery_codes
     avalon_reference_rate_status avalon_reference_rates avalon_retirement_holds avalon_routine_preferences
     avalon_scheduled_admissions avalon_scheduled_control avalon_scheduled_memory avalon_scheduled_results
     avalon_scheduled_tasks avalon_schedules avalon_scope_members avalon_secret_allow avalon_session_bindings avalon_session_seen
     avalon_sql_migrations avalon_statement_password_budget avalon_statement_passwords
     avalon_task_charges avalon_tasks_keys avalon_team_agents avalon_team_memory avalon_team_seqs avalon_trigger_fires
     avalon_trigger_inbox avalon_trigger_settings avalon_triggers avalon_trouble_agents avalon_troubles
     avalon_visual_hosts avalon_visual_outside avalon_visual_seal avalon_waiting avalon_wakeup_outside_reads
     avalon_wakeup_sensitive_reads avalon_wakeups avalon_worker_attempts avalon_worker_charges
     avalon_worker_network`,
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
    WHERE m.type = 'table' AND m.name GLOB 'avalon_*' AND m.name NOT GLOB 'avalon_engine_*'
      AND m.name NOT GLOB 'avalon_k_*' AND p.hidden <> 1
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
