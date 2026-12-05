export const emptyKinTables = new Set([
  "kin_approver_key_confirmations",
  "kin_approver_keys",
  "kin_auth_key_repairs",
  "kin_auth_paired_sessions",
  "kin_auth_session_keys",
  "kin_bank_alerts",
  "kin_connection_asks",
  "kin_connection_calls",
  "kin_connection_cursors",
  "kin_connection_tools",
  "kin_connection_turn_spend",
  "kin_connections",
  "kin_floor_grants",
  "kin_key_pushes",
  "kin_people_invites",
  "kin_push_devices",
  "kin_push_devices_next",
  "kin_secret_allow",
  "kin_session_bindings",
  "kin_statement_password_budget",
  "kin_statement_passwords",
  "kin_tasks_keys",
  "kin_webhook_sources",
]);

export const threadTables = new Set([
  "orchestration_v2_events",
  "orchestration_v2_projection_context_handoffs",
  "orchestration_v2_projection_context_transfers",
  "orchestration_v2_projection_messages",
  "orchestration_v2_projection_nodes",
  "orchestration_v2_projection_plans",
  "orchestration_v2_projection_run_attempts",
  "orchestration_v2_projection_runs",
  "orchestration_v2_projection_runtime_requests",
  "orchestration_v2_projection_subagents",
  "orchestration_v2_projection_thread_item_counts",
  "orchestration_v2_projection_threads",
  "orchestration_v2_projection_turn_item_counts",
  "orchestration_v2_projection_turn_items",
  "orchestration_v2_turn_item_positions",
  "projection_threads",
]);

export const keepsRows = (table: string) =>
  (table.startsWith("kin_") && !emptyKinTables.has(table)) ||
  threadTables.has(table) ||
  [
    "effect_sql_migrations",
    "orchestration_events",
    "orchestration_v2_projection_metadata",
    "projection_projects",
  ].includes(table);

export const replayBrowserHeaders = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "connect-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "form-action 'self'",
    "base-uri 'none'",
  ].join("; "),
  "Referrer-Policy": "no-referrer",
  "X-DNS-Prefetch-Control": "off",
};
