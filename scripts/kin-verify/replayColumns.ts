// Retained SQLite columns are reviewed explicitly; other T3 tables default to empty.
export const replayColumns = new Map([
  ["effect_sql_migrations", "created_at migration_id name"],
  ["kin_agent_defaults", "models_json org_id scout_model_json"],
  ["kin_agent_threads", "agent_id chat_id ended_at org_id started_at thread_id"],
  [
    "kin_agents",
    "agent_id created_at display_name org_id owner_person_id paused_at retired_at retired_by_person_id role",
  ],
  ["kin_amount_notices", "chat_id message_id org_id record_id reported_at"],
  [
    "kin_arrivals",
    "agent_id arrival_id class connection_id event_id from_address has_file mail_key message_id noticed_at org_id outcome reason received_at refs_json retry_at rule_held_at rule_hold_reason rule_id rule_mail_key rule_playbook_route rule_state sender_check settled_at state thread_id tries wakeup_id",
  ],
  [
    "kin_asks",
    "about_json agent_id agent_name answer_json ask_id asked_at asker_chat_id buttons_json chat_id chat_name client_action_id due_at due_woken_at ended_at ending expires_at org_id person_id person_name protected question recipient request_key serial widget_id",
  ],
  ["kin_audit", "at entry_json event hash id org_id prev_hash seq"],
  [
    "kin_bank_senders",
    "accounts_json address bank_key bank_name created_at decided_at decided_by_person_id first_seen_at last_seen_at matched_from org_id seen_accounts_json seen_count state",
  ],
  [
    "kin_bank_statement_entries",
    "action after_json bank_record_id org_id payment_id prior_json row_index seq statement_id target_record_id",
  ],
  [
    "kin_bank_statements",
    "account agent_id applied_at applied_by attachment_id chat_id chat_password_attempts created_at draft_json file_name generation org_id pages_json password_attempts password_widget_id proof_rounds read_at reason review_hash review_json review_widget_id selection_json source statement_id status undone_at wakeup_id",
  ],
  [
    "kin_bill_mail",
    "address asked_by_person_id batch_id connection_id done_at mail_key message_id next_at org_id queued_at reason received_at state thread_id tries",
  ],
  [
    "kin_bill_reads",
    "added_at added_by_person_id agent_id attachment_id batch_id card_chat_id chat_id cut_box_json cut_page dismissed_at duplicate_of event_id file_type mail_at mail_from message_id mime_type name org_id parent_sha256 position preview_id problem read_at read_json reads record_id said_json sha256 size_bytes state widget_id",
  ],
  ["kin_bill_requests", "created_at input_hash kind org_id person_id request_id result_json"],
  [
    "kin_bill_sender_mail",
    "address connection_id mail_key message_id org_id received_at thread_id",
  ],
  [
    "kin_bill_senders",
    "address card_day created_at decided_at decided_by_person_id first_seen_at known_biller last_seen_at name org_id seen_count state widget_id",
  ],
  [
    "kin_budget",
    "day exhausted_notified_at lead_units org_id teammates_notified_at warned_at worker_units",
  ],
  ["kin_budget_charges", "day org_id teammate tokens_json units wakeup_id"],
  ["kin_budget_limits", "limits_json org_id"],
  ["kin_cache_parts", "agent_id fingerprint last_request_at last_turn_at model org_id seat"],
  ["kin_card_plans", "chat_id created_at option_id org_id plan_json ran_message_id widget_id"],
  ["kin_chat_levels", "agent_id chat_id level level_since org_id"],
  [
    "kin_chat_members",
    "agent_id chat_id joined_at joined_seq left_at member_id muted_until org_id person_id pinned_at principal_kind role",
  ],
  ["kin_chat_pins", "chat_id org_id pin_id pinned_at pinned_by_person_id record_id"],
  [
    "kin_chats",
    "archived_at change_seq chat_id cleared_change_seq cleared_seq created_at direct_key kind last_message_at last_seq lead_agent_id org_id shared_at shared_from_seq team_id title",
  ],
  [
    "kin_client_builds",
    "build first_seen_at kin_level last_seen_at os person_id session_id surface",
  ],
  [
    "kin_client_touches",
    "at created_at kind logged_by_id logged_by_kind note org_id origin_key party_id person_id removed_at touch_id",
  ],
  ["kin_company_profile", "org_id profile_json rev updated_at updated_by_id updated_by_kind"],
  ["kin_company_settings", "org_id rev settings_json"],
  ["kin_company_shell", "org_id rev set_at set_by shell_json"],
  ["kin_cursor", "after_sequence consumer org_id"],
  ["kin_deferral_runs", "due_at item_id on_due org_id snapshot_json state updated_at"],
  [
    "kin_discussions",
    "after_objection ask_agent_id ask_chat_id card_json chaired chat_id created_at decider_agent_id discussion_id ended_at final last_at messages objection_used offers_json open_key opened_by_agent_id org_id origin outcome pending_json question speakers_json state told_at topic turn_json units widened",
  ],
  ["kin_doc_files", "attachment_id created_at mime_type org_id page_sha256 record_id"],
  [
    "kin_doc_job_figures",
    "currency entry_record_id number org_id rendered_at tax_minor taxes_json total_minor worker_id",
  ],
  [
    "kin_doc_jobs",
    "agent_id answered_author_id answered_author_kind answered_message_id asked_by_person_id audience branch chat_id collected_at compared created_at doc_origin entry_record_id given_json inputs_sha256 mode number org_id outcome_json passes recipe recipe_commit references_json removed_at request_sha256 sensitive title wakeup_id worker_id worktree_path",
  ],
  [
    "kin_doc_versions",
    "actor_id actor_kind answered_author_id answered_author_kind answered_message_id audience base_version body body_kind chat_id created_at file_attachment_id file_json kind operations_json org_id origin_key record_id restored_from summary title version via wakeup_id worker_id",
  ],
  ["kin_dream_charges", "day org_id thread_id tokens_json units"],
  [
    "kin_dream_runs",
    "base_head branch dream_id dream_json ended_at failure full head material_from material_until org_id owner_date started_at status thread_id",
  ],
  ["kin_event_outside", "event_id org_id outside_from"],
  [
    "kin_events",
    "agent_id attempts budget_deferred dedupe_key event_id held_by json not_before org_id priority queued_at received_at replied_at state tag wakeup_id",
  ],
  [
    "kin_executions",
    "action_id error finished_at github_request_id grant_id merge_commit_sha org_id outcome started_at write_started_at",
  ],
  [
    "kin_file_changes",
    "actor_id actor_kind after_audience after_sha at batch_id before_audience before_sha chat_id coding_agent_key file_id for_person_id from_name from_parent op org_id seq source_key to_name to_parent undone_in wakeup_id",
  ],
  ["kin_file_copies", "attachment_id bytes made_at org_id sha256"],
  ["kin_file_plans", "ask expires_at made_at org_id person_id plan_id seal used_at"],
  [
    "kin_files",
    "audience bytes changed_at changed_by_id changed_by_key changed_by_kind created_at device disk_key disk_name doc_version file_id inode kind mime_type name name_key org_id owners_only parent_id record_id role serial sha256 source_key trashed_at trashed_by_id trashed_by_key trashed_by_kind trashed_reach_json untrusted",
  ],
  ["kin_floor_notices", "agent_id chat_id message_id org_id posted_at"],
  [
    "kin_floor_runs",
    "agent_turns chat_id last_speaker mention_queue opened_at opened_by org_id run_id spoken state",
  ],
  ["kin_gate_hits", "agent_id at attempted org_id person_id place rule wakeup_id"],
  ["kin_github_agent_pulls", "checks_etag head_sha number open org_id repo"],
  ["kin_github_branch_guards", "branch by_kin checked_at kin_ruleset_id org_id problem repo state"],
  ["kin_github_handled", "agent_id at number org_id outcome repo review_url trigger_key"],
  ["kin_github_owner_uses", "agent_name at command org_id repo use_id"],
  ["kin_github_repo_prefs", "mentions org_id repo updated_at watched"],
  [
    "kin_github_watch",
    "checked_at events_etag login next_at notifications_modified org_id problem repos_at repos_json since_at started_at",
  ],
  [
    "kin_grants",
    "accepted_at action_id approver_human_id compact consumed_at exp_s grant_id iat_s jti key_thumbprint org_id revision",
  ],
  [
    "kin_handoffs",
    "asked_message_id created_at event_id from_agent_id message_id org_id reply_message_id route_state route_widget_id to_agent_id to_chat_id wants_answer",
  ],
  [
    "kin_held_posts",
    "agent_id audience body chat_id deliver_at delivered_at held_at hold_id kind org_id person_id relay_json waits",
  ],
  [
    "kin_holds",
    "decline_json for_person_id hold_id lifted_at lifted_by_id lifted_by_kind note on_word_of org_id record_id set_at set_by_id set_by_kind until_at",
  ],
  [
    "kin_import_runs",
    "action batch finished_at lists_json org_id person_id seq started_at summary_json",
  ],
  [
    "kin_issued_numbers",
    "issued_at issued_by_id issued_by_kind number org_id record_id register_id seq series tax_by_customer",
  ],
  ["kin_lead_access", "agent_id granted_at granted_by org_id person_id revoked_at"],
  [
    "kin_lead_deliveries",
    "agent_id chat_id created_at deadline_at event_id fallback_body kind message_id org_id state_json status updated_at widget_id widget_type",
  ],
  ["kin_lead_tool_calls", "call_key org_id request_hash wakeup_id"],
  [
    "kin_leads",
    "agent_id charter created_by_person_id domain level level_since models_json name org_id owner_chat_id public_intro role_tags_json thread_id worker_projects_json",
  ],
  [
    "kin_list_proposals",
    "agent_id chat_id chat_seq defined_at definition_json extends_existing org_id proposal_id proposed_at register_id wakeup_id widget_id",
  ],
  ["kin_looks", "looked_at org_id person_id record_id"],
  [
    "kin_mail_rule_runs",
    "arrival_id event_id hold_reason manual org_id outcome rule_id settled_at state wakeup_id",
  ],
  [
    "kin_mail_rules",
    "activation agent_id cap_told chat_id connection_id content_sha256 created_at fired last_wake_at match_json month monthly_cap org_id paused_why rule_id said_by source_event state updated_at what",
  ],
  ["kin_memory_heads", "branch head org_id"],
  [
    "kin_memory_labels",
    "classified held_at item_id org_id shared_at shared_content shared_how suggested_at suggested_content",
  ],
  ["kin_memory_reads", "item_id last_read_at org_id"],
  ["kin_memory_shared_writes", "bytes item_id org_id person_id wakeup_id written_at"],
  ["kin_message_attachments", "attachment_id chat_id message_id org_id"],
  ["kin_message_names", "message_id names_json org_id"],
  [
    "kin_messages",
    "ask_ref_json attachments_json author_agent_id author_kind author_member_id author_owner_person_id author_person_id author_role author_thread_id body change_seq chat_id client_message_id created_at discussion_id edited_at embeds_json file_refs_json floor_run_id form intent kind lapsed_question_json mentions_json message_id org_id origin_json refs_json relay_json reply_to sent_by seq silent source_wakeup_id status when_json widget_id withdrawn_json",
  ],
  [
    "kin_money_budget_receipts",
    "at budget_id currency limit_minor org_id outcome source_event_id target_key was_minor",
  ],
  [
    "kin_money_budgets",
    "budget_id category currency limit_minor org_id project_id set_at set_by_id set_by_kind",
  ],
  ["kin_number_series", "last_seq org_id register_id series"],
  [
    "kin_number_values",
    "agent_id as_of created_at org_id person_id record_id recorder_name request_hash seq source value write_key",
  ],
  ["kin_offline_skips", "at kind org_id reason ref"],
  [
    "kin_org_state",
    "last_alive_at offline_notices_json org_id paused paused_at paused_by reason stop_managed",
  ],
  ["kin_orgs", "created_at name org_id"],
  [
    "kin_outside_reads",
    "content_sha created_at item_id org_id outcome read_at reader route_json source state tries verdict_json",
  ],
  [
    "kin_pending_actions",
    "action_id created_at expires_at idempotency_key kind nonce org_id provenance_json reason requested_by_agent_id requested_by_thread_id required_approvers_json resolved_json revision state state_reason target_digest target_json updated_at",
  ],
  [
    "kin_people",
    "access answers_ring avatar_attachment_id away_until chats_settle_after_hours created_at display_name github_login handle hold_outside_hours morning_json org_id person_id profile_updated_at quiet_hours_json removed_access_json removed_at role_tags_json sees_clients sees_docs sees_money skills talk_style time_zone work_hours_json",
  ],
  ["kin_picture_counts", "agent_id at count count_id made_json month org_id person_id state"],
  ["kin_picture_images", "attachment_id org_id page prompt record_id version"],
  [
    "kin_picture_settings",
    "key_saved_at model monthly_limit org_id updated_at updated_by warned_month",
  ],
  ["kin_ping_deliveries", "item_count item_id message_id org_id person seq"],
  ["kin_ping_escalations", "escalated_at item_id org_id waiting_id"],
  ["kin_ping_items", "first_day first_seq item_id org_id person request_json stopped_at"],
  ["kin_ping_ledger", "day escalated_at item_id org_id person pinged_at"],
  [
    "kin_pr_review_posts",
    "agent_id decided_at number org_id post_id proposed_at repo review_json state url widget_id",
  ],
  ["kin_private_turns", "marked_at org_id person_id wakeup_id"],
  [
    "kin_profile_changes",
    "agent_id applied_at base_rev change_id declined_at org_id patch_json proposed_at wakeup_id widget_id",
  ],
  [
    "kin_provider_plan_notices",
    "account_key org_id provider_instance_id reset_minute warned_at window_kind",
  ],
  [
    "kin_pull_requests",
    "author checks checks_sha draft head_ref head_repo head_sha number opened_at org_id ready_at repo review review_requested_at state title updated_at url",
  ],
  [
    "kin_pulse_facts",
    "cleared_at fact_key first_seen_at handled_at handled_by_id handled_by_kind handled_note handled_until last_seen_at org_id scope_json sense subject_record_id woke_at",
  ],
  ["kin_pulse_nudges", "agent_id chat_id day fact_key org_id person_id sent_at"],
  ["kin_pulse_seeds", "org_id seed seeded_at"],
  ["kin_pulse_told", "event_id fact_key org_id person_id sig told_at"],
  ["kin_push_about", "at key org_id ref"],
  ["kin_push_rings", "org_id person_id rang_at"],
  ["kin_push_sent", "chat_id message_id org_id person_id sent_at seq topic version withdrawn_at"],
  [
    "kin_questions",
    "about act_at agent_id answer approved_at asked_at card_json chat_id closed_at default_label draft_json draft_made_json due_at for_chat_id for_person_id intent kind message_id options_json org_id person_id question question_id raise_widget_id raised_at safe state widget_id",
  ],
  [
    "kin_reach_limits",
    "lifted_at lifted_by_person_id limit_id one_id one_kind org_id other_id other_kind set_at set_by_person_id",
  ],
  ["kin_reaction_wakes", "answer chat_id emoji message_id org_id wakes woke_at"],
  ["kin_reactions", "chat_id created_at emoji member_id message_id org_id removed_at woke_at"],
  ["kin_read_state", "answered_seq chat_id last_read_seq member_id org_id updated_at"],
  [
    "kin_receipt_proposals",
    "agent_id chat_id decided_at org_id proposal_id proposed_at receipt_key request_json snapshot_json state wakeup_id widget_id",
  ],
  ["kin_recipe_defaults", "list org_id recipe set_at set_by_person_id"],
  ["kin_recipe_label_baselines", "commit_sha org_id recorded_at"],
  ["kin_recipe_labels", "cleared_by_person_id commit_sha labelled_at org_id recipe sensitive"],
  [
    "kin_recommendations",
    "change_json decided_at decided_by ended_at noticed org_id posted_at quiet_until rec_id rule state subject widget_id",
  ],
  [
    "kin_record_changes",
    "actor_id actor_kind asked_by_person_id at chat_id coding_agent_key fields_json kind org_id record_id rev seq via wakeup_id",
  ],
  ["kin_record_comment_files", "attachment_id comment_id org_id"],
  [
    "kin_record_comments",
    "asked_by_person_id author_id author_kind body coding_agent_key comment_id created_at files_json org_id record_id removed_at removed_by_id removed_by_kind request_hash seq",
  ],
  ["kin_record_cursors", "agent_id chat_id org_id pending_msg_seq pending_seq seq"],
  ["kin_record_links", "chat_id created_at kind label org_id record_id relation target"],
  [
    "kin_record_payments",
    "amount_minor created_at created_by_id created_by_kind currency note org_id origin_key paid_on payment_id rate received_currency received_minor record_id voided_at withheld",
  ],
  [
    "kin_records",
    "amount_minor asked_by_person_id assigned_at assigned_by_agent_id assigned_by_person_id category closed_at confirmed created_at created_by_id created_by_kind currency date_all_day date_at due_all_day due_at end_at fields_json handed_back_at handed_back_id handed_back_kind key marked_by_person_id notes notes_by org_id origin_key owner_id owner_kind party_id project_id record_id register_id repeat_json repo request_hash rev sensitive side source_chat_id source_message_id state steps_json team_shared title title_by updated_at urgent waiting_on_id waiting_on_kind",
  ],
  [
    "kin_reference_rate_status",
    "failing_since last_attempt_at last_day last_error last_success_at source",
  ],
  ["kin_reference_rates", "currency day fetched_at per_eur source"],
  [
    "kin_registers",
    "archived_at bank_register built_in created_at definition_json key_prefix name next_number org_id register_id rev",
  ],
  ["kin_retirement_holds", "agent_id held_at kind next_run_at org_id target_id"],
  ["kin_routine_folds", "due_at fire_id fold_into org_id routine"],
  ["kin_routine_preferences", "enabled org_id paused routine"],
  ["kin_scheduled_tasks", "chat_id item_id org_id paused recorded_at run_now_at state updated_at"],
  [
    "kin_schedules",
    "agent_id asked_sha256 audience chat_id check_in content_sha256 created_at deleted_at inbox_thread_id loose_at org_id owner_time_json pending_enabled run_now_at said_by schedule_id source_event task_id updated_at",
  ],
  ["kin_search_rows", "id org_id part record_id"],
  [
    "kin_session_seen",
    "agent_id chat_id compaction_started_at compaction_usage native_session_id org_id provider_thread_id snapshot_json summary summary_at thread_id transcript_path wakeup_id",
  ],
  [
    "kin_shadow_entries",
    "agent_id created_at entry_id input_json level org_id reviewed_at tool unlocks_level verdict verdict_note wakeup_id would_target",
  ],
  [
    "kin_social_groups",
    "accounts_json checked_at created_at group_id org_id party_id problem profile_id profile_name removed_at service",
  ],
  [
    "kin_social_posts",
    "account_id agent_id at_ms attempt_at caption card_id confirmed_at confirmed_by created_at digest group_id kind media_json org_id polled_at post_id reason service_post_id state updated_at url where_text",
  ],
  ["kin_sql_migrations", "created_at migration_id name"],
  ["kin_task_charges", "day org_id thread_id tokens_json units"],
  ["kin_team_agents", "agent_id org_id set_at set_by"],
  ["kin_team_memory", "is_on org_id set_at set_by"],
  ["kin_team_seqs", "org_id person_id seq"],
  ["kin_trigger_fires", "fire_id fired_at org_id"],
  [
    "kin_trigger_inbox",
    "attempts consumed_at fire_id org_id outcome_json payload_json received_at retry_at",
  ],
  [
    "kin_trigger_settings",
    "dream evening_summary full_rebuild_weekday morning_brief org_id owner_check owner_check_weekday quiet_hours_json time_zone",
  ],
  [
    "kin_triggers",
    "created_at enabled last_fire_id next_run_at org_id schedule_json subject_json time_zone trigger_id updated_at",
  ],
  ["kin_trouble_agents", "agent_id instance_id name org_id trouble_id worked_at"],
  [
    "kin_troubles",
    "auto_clean_at backup_configured cause closed_at detail last_good_at opened_at org_id reset_at told_at trouble_id",
  ],
  [
    "kin_turn_figures",
    "agent_id attachment_id chat_id client_message_id created_at embed_json figure_id kind message_id org_id wakeup_id",
  ],
  ["kin_visual_hosts", "added_by created_at host org_id"],
  [
    "kin_waiting",
    "chat_id created_at message_id org_id person_id reason resolution resolved_at waiting_id widget_id",
  ],
  ["kin_wakeup_outside_reads", "org_id read_at source wakeup_id"],
  ["kin_wakeup_sensitive_reads", "org_id read_at wakeup_id"],
  [
    "kin_wakeups",
    "aborted_at agent_id audience cache_measurement cache_part cache_request_started_at carry_json context_tokens delta_json ended_at ending enqueued_at event_ids first_token_at kind last_request_at last_request_kin_at launched_at memory_commit model org_id posted_at prepared_at prompt_index quiet_since resumed retired_at run_id settled_at shared_since standing_key started_at status thread_id tokens_json tools_json wakeup_id",
  ],
  [
    "kin_watch_looks",
    "arrival_id at by counts_json did evidence_json line look_id org_id outcome outside round_id scout_thread_id tokens_json units wakeup_id watch_id why",
  ],
  [
    "kin_watches",
    "about agent_id aside aside_until asked_look_at audience closed_at closed_by_id closed_by_kind closed_how closes_when condition_json created_at for_person_id interval_ms kind last_line last_outcome latest_by looked_at next_look_at org_id record_id set_after_outside set_by_id set_by_kind source source_key state subject_ref updated_at urgent_asked watch_id why",
  ],
  [
    "kin_widgets",
    "awaiting_json chat_id closed_at feed_key feed_kind message_id org_id pinned_at revision source_item_id source_thread_id state_json type updated_at widget_class widget_id",
  ],
  [
    "kin_worker_attempts",
    "agent_id approved_at approved_by approved_sha approved_title committed_sha declined_at declined_by files_json intent intent_sha legacy noticed_at org_id public_at pull_request_number pull_request_url pushed_sha ready_at ready_card_id ready_sha ready_title reviewed_sha sensitive_at source_event_id started_at stop_key stop_label stop_reason stop_state stopped_at unchecked_at visibility withdrawn_at worker_id",
  ],
  ["kin_worker_charges", "day org_id run_id tokens_json units worker_id"],
  ["kin_worker_network", "allowed changed_at changed_by host org_id"],
  [
    "kin_workers",
    "agent_id chat_id context ended_at environment_id kind model_json moved_at org_id project_id provenance_json pull_request_number pull_request_url remote_project_id report_json repository_key review_of started_at status target_branch target_pr thread_id title wakeup_id worker_id",
  ],
  [
    "orchestration_events",
    "actor_kind aggregate_kind application_event_version causation_event_id command_id correlation_id event_id event_type metadata_json occurred_at payload_json sequence stream_id stream_version",
  ],
  [
    "orchestration_v2_events",
    "command_id driver event_id event_type node_id occurred_at payload_json provider provider_instance_id raw_event_id run_id sequence thread_id",
  ],
  [
    "orchestration_v2_projection_context_handoffs",
    "context_handoff_id payload_json status strategy target_run_id thread_id to_provider_thread_id updated_at",
  ],
  [
    "orchestration_v2_projection_context_transfers",
    "context_transfer_id payload_json source_provider source_provider_instance_id source_thread_id status target_provider target_provider_instance_id target_run_id target_thread_id type updated_at",
  ],
  [
    "orchestration_v2_projection_messages",
    "created_at message_id node_id payload_json role run_id search_text streaming thread_id updated_at",
  ],
  [
    "orchestration_v2_projection_metadata",
    "last_sequence projection_name schema_version updated_at",
  ],
  [
    "orchestration_v2_projection_nodes",
    "checkpoint_scope_id completed_at kind node_id parent_node_id payload_json provider_thread_id provider_turn_id root_node_id run_id runtime_request_id started_at status thread_id",
  ],
  [
    "orchestration_v2_projection_plans",
    "kind node_id payload_json plan_id run_id status thread_id",
  ],
  [
    "orchestration_v2_projection_run_attempts",
    "attempt_id attempt_ordinal payload_json provider provider_instance_id provider_thread_id provider_turn_id root_node_id run_id status thread_id",
  ],
  [
    "orchestration_v2_projection_runs",
    "completed_at ordinal payload_json provider provider_instance_id provider_thread_id requested_at run_id status thread_id",
  ],
  [
    "orchestration_v2_projection_runtime_requests",
    "created_at kind node_id payload_json provider_turn_id resolved_at runtime_request_id status thread_id",
  ],
  [
    "orchestration_v2_projection_subagents",
    "child_thread_id completed_at completion_delivery_state driver origin parent_node_id payload_json provider provider_instance_id provider_thread_id run_id started_at status subagent_id thread_id updated_at",
  ],
  ["orchestration_v2_projection_thread_item_counts", "item_count thread_id"],
  [
    "orchestration_v2_projection_threads",
    "active_provider_thread_id archived_at created_at default_provider deleted_at fork_run_ids_json interaction_mode payload_json project_id provider_instance_id runtime_mode thread_id title updated_at",
  ],
  ["orchestration_v2_projection_turn_item_counts", "item_count run_key thread_id"],
  [
    "orchestration_v2_projection_turn_items",
    "inline_work_output node_id ordinal parent_item_id payload_json provider_thread_id provider_turn_id run_id status thread_id turn_item_id type updated_at",
  ],
  ["orchestration_v2_turn_item_positions", "ordinal thread_id turn_item_id"],
  [
    "projection_projects",
    "archived_at auto_pull created_at default_model_selection_json default_thread_env_mode deleted_at favicon_path has_custom_title pinned_at project_icon_json project_id scripts_json title tracked_folders_json updated_at workspace_root",
  ],
  [
    "projection_threads",
    "active_order_key archived_at auto_settle_disabled_at branch branch_pull_request_json created_at deleted_at has_actionable_proposed_plan interaction_mode latest_turn_id latest_user_message_at linked_pull_request_json model_selection_json pending_approval_count pending_user_input_count pin_order_key pinned_at project_id runtime_mode settled_at settled_override snoozed_at snoozed_until thread_id title title_regeneration_request_id title_regeneration_started_at title_state_json unsettled_at updated_at worktree_path",
  ],
]);
