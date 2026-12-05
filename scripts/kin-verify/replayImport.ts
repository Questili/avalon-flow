// @effect-diagnostics nodeBuiltinImport:off -- the developer-only import takes a read-only SQLite snapshot.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type * as NodeSqlite from "node:sqlite";
import * as DateTime from "effect/DateTime";

import { sqlite } from "./actors.ts";
import { gitHead, isInside, LIVE_T3, ROOT } from "./instance.ts";
import { replayColumns, replayOtherColumns } from "./replayColumns.ts";
import { keepsRows, threadTables } from "./replayPolicy.ts";
import { VerifyError } from "./rpc.ts";

export const DATABASE = "statev2.sqlite";
export const BASELINE = "baseline.sqlite";
const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function pathOutside(root: string, parent: string) {
  const safe = (candidate: string) => {
    if (
      [LIVE_T3, NodePath.dirname(LIVE_T3) + "/.kin", ROOT].some((dir) => isInside(candidate, dir))
    )
      throw new VerifyError("Replay data must be outside the checkout and both live app homes.");
  };
  // Resolve existing ancestors before creating anything; a child of a symlink need not exist yet.
  let current = NodePath.resolve(root);
  while (!NodeFS.existsSync(current)) {
    safe(current);
    current = NodePath.dirname(current);
  }
  safe(root);
  safe(NodePath.join(NodeFS.realpathSync(current), NodePath.relative(current, root)));
  if (NodeFS.existsSync(parent)) safe(parent);
}

export function rejectLiveSnapshot(snapshot: string) {
  const source = NodeFS.realpathSync(snapshot);
  const info = NodeFS.statSync(source);
  if (
    !info.isFile() ||
    [LIVE_T3, NodePath.join(NodePath.dirname(LIVE_T3), ".kin")].some((home) =>
      isInside(source, home),
    )
  )
    throw new VerifyError("Use a detached SQLite snapshot, not a live app database.");
  // Refuse hardlinks too, without opening either live database.
  for (const home of [LIVE_T3, NodePath.join(NodePath.dirname(LIVE_T3), ".kin")]) {
    const live = NodeFS.statSync(NodePath.join(home, "userdata", DATABASE), {
      throwIfNoEntry: false,
    });
    if (live !== undefined && info.ino === live.ino && info.dev === live.dev)
      throw new VerifyError("Use a detached SQLite snapshot, not a live app database.");
  }
  return { source, takenAt: Math.trunc(info.mtimeMs), size: info.size };
}

const tables = (db: NodeSqlite.DatabaseSync) =>
  db
    .prepare(
      "SELECT name, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    )
    .all()
    .map(({ name, wr }) => ({ name: String(name), withoutRowid: wr === 1 }));

const columns = (db: NodeSqlite.DatabaseSync, table: string) =>
  db
    .prepare("SELECT name FROM pragma_table_xinfo(?) ORDER BY name")
    .all(table)
    .map(({ name }) => String(name));

export function verifyReplaySchema(db: NodeSqlite.DatabaseSync) {
  const objects = db
    .prepare(
      "SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    )
    .all();
  for (const entry of objects) {
    const name = String(entry.name);
    const reviewed = replayColumns.get(name) ?? replayOtherColumns.get(name);
    if (reviewed === undefined)
      throw new VerifyError(`Replay import has not reviewed table ${name}.`);
    const known = reviewed.split(" ");
    const unknown = columns(db, name).filter((column) => !known.includes(column));
    if (unknown.length > 0)
      throw new VerifyError(
        `Replay import has not reviewed columns in ${name}: ${unknown.join(", ")}.`,
      );
  }
}

function cloneInMemory(source: NodeSqlite.DatabaseSync, target: NodeSqlite.DatabaseSync) {
  if (
    !("serialize" in source) ||
    typeof source.serialize !== "function" ||
    !("deserialize" in target) ||
    typeof target.deserialize !== "function"
  )
    throw new VerifyError("Replay import needs the repository's Node 26 runtime.");
  const bytes: unknown = source.serialize();
  if (!(bytes instanceof Uint8Array) || bytes.length < 100)
    throw new VerifyError("Source isn't a SQLite snapshot.");
  const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  // SQLite can't open a deserialized WAL database; serialize includes the committed pages in WAL.
  bytes[18] = bytes[19] = 1;
  target.deserialize(bytes);
  return hash;
}

export function stripAndStamp(
  db: NodeSqlite.DatabaseSync,
  takenAt: number,
  hash: string,
  commit: string,
) {
  verifyReplaySchema(db);
  const names = new Map(tables(db).map((entry) => [entry.name, entry]));
  const required = [
    "kin_orgs",
    "kin_people",
    "kin_agent_threads",
    "kin_wakeups",
    "kin_sql_migrations",
    "effect_sql_migrations",
  ];
  if (
    required.some((name) => !names.has(name)) ||
    [...names.keys()].some((name) => name.startsWith("kin_replay_"))
  )
    throw new VerifyError(
      "Import an original Avalon Flow snapshot, not an empty or already sealed database.",
    );
  if (
    !db
      .prepare(
        "SELECT 1 FROM kin_people WHERE org_id = 'kin-default' AND person_id = 'kin-default-owner'",
      )
      .get()
  )
    throw new VerifyError("Snapshot does not hold the reserved company and owner.");

  const operations: Record<string, number> = {};
  const run = (name: string, statement: string, ...params: (number | string)[]) => {
    operations[name] = Number(db.prepare(statement).run(...params).changes);
  };
  const guarded = (table: string, statement: string, ...params: (number | string)[]) => {
    if (names.has(table)) run(table, statement, ...params);
  };
  const copyTime = DateTime.formatIso(DateTime.makeUnsafe(takenAt));
  db.exec("PRAGMA foreign_keys = OFF; PRAGMA temp_store = MEMORY; BEGIN IMMEDIATE;");
  try {
    db.exec(`CREATE TABLE kin_replay_native_schedules (
      task_id TEXT PRIMARY KEY, title TEXT NOT NULL, enabled INTEGER NOT NULL,
      schedule_json TEXT NOT NULL, next_run_at TEXT, last_run_at TEXT, prompt TEXT NOT NULL
    ) STRICT`);
    if (names.has("kin_schedules") && names.has("scheduled_tasks"))
      run(
        "native schedule display rows",
        `INSERT INTO kin_replay_native_schedules
        SELECT task_id, title, enabled, schedule_json, next_run_at, last_run_at, ''
        FROM scheduled_tasks
        WHERE task_id IN (SELECT task_id FROM kin_schedules)
          AND json_valid(schedule_json) AND json_extract(schedule_json, '$.type') IN ('fixed_time', 'once')`,
      );
    for (const [name] of names) if (!keepsRows(name)) run(name, `DELETE FROM ${identifier(name)}`);
    for (const name of ["sqlite_stat1", "sqlite_stat4"])
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'").get(name))
        run(name, `DELETE FROM ${identifier(name)}`);

    db.exec(`CREATE TEMP TABLE replay_threads (id TEXT PRIMARY KEY) WITHOUT ROWID;
      INSERT INTO replay_threads SELECT thread_id FROM kin_agent_threads;
      CREATE TEMP TABLE replay_projects (id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE kin_replay_interruptions (
        kind TEXT NOT NULL, id TEXT NOT NULL, thread_id TEXT, original_status TEXT NOT NULL,
        original_recovery TEXT, PRIMARY KEY (kind, id)
      );`);
    if (names.has("orchestration_v2_projection_threads"))
      db.exec(`INSERT INTO replay_threads
        SELECT t.thread_id FROM orchestration_v2_projection_threads t
        WHERE t.thread_id NOT IN (SELECT id FROM replay_threads)
          AND COALESCE(json_extract(t.payload_json, '$.lineage.rootThreadId'), t.thread_id)
          IN (SELECT COALESCE(json_extract(p.payload_json, '$.lineage.rootThreadId'), p.thread_id)
            FROM orchestration_v2_projection_threads p WHERE p.thread_id IN (SELECT id FROM replay_threads));
        INSERT INTO replay_projects
          SELECT DISTINCT project_id FROM orchestration_v2_projection_threads
          WHERE thread_id IN (SELECT id FROM replay_threads);`);
    for (const table of threadTables) {
      if (!names.has(table)) continue;
      const cols = columns(db, table);
      const predicate = cols.includes("thread_id")
        ? "thread_id IS NULL OR thread_id NOT IN (SELECT id FROM replay_threads)"
        : "source_thread_id NOT IN (SELECT id FROM replay_threads) OR target_thread_id NOT IN (SELECT id FROM replay_threads)";
      run(`trim:${table}`, `DELETE FROM ${identifier(table)} WHERE ${predicate}`);
    }
    guarded(
      "projection_projects",
      `DELETE FROM projection_projects WHERE project_id NOT IN (SELECT id FROM replay_projects)`,
    );
    guarded(
      "orchestration_events",
      `DELETE FROM orchestration_events
      WHERE NOT ((aggregate_kind = 'thread' AND stream_id IN (SELECT id FROM replay_threads))
         OR (aggregate_kind = 'project' AND stream_id IN (SELECT id FROM replay_projects)))`,
    );
    guarded(
      "projection_projects",
      `UPDATE projection_projects
      SET auto_pull = 0, scripts_json = '[]', tracked_folders_json = '[]', favicon_path = NULL
      WHERE auto_pull <> 0 OR scripts_json <> '[]' OR tracked_folders_json <> '[]' OR favicon_path IS NOT NULL`,
    );
    guarded(
      "projection_threads",
      `UPDATE projection_threads SET worktree_path = NULL
      WHERE worktree_path IS NOT NULL`,
    );

    if (names.has("orchestration_v2_projection_threads")) {
      db.exec(`INSERT INTO kin_replay_interruptions
          SELECT 'limit-recovery', thread_id, thread_id, 'pending', json_extract(payload_json, '$.limitRecovery')
          FROM orchestration_v2_projection_threads WHERE json_type(payload_json, '$.limitRecovery') = 'object';`);
      run(
        "thread recovery and worktree links",
        `UPDATE orchestration_v2_projection_threads AS t
        SET active_provider_thread_id = NULL, payload_json = json_set(
          json_remove(payload_json, '$.limitRecovery', '$.delegatedFrom.authToken'),
          '$.worktreePath', NULL, '$.activeProviderThreadId', NULL,
          '$.pullRequests', json(COALESCE((SELECT json_group_array(json_remove(link.value, '$.watch'))
            FROM json_each(t.payload_json, '$.pullRequests') link), '[]')))
        WHERE active_provider_thread_id IS NOT NULL OR json_type(payload_json, '$.limitRecovery') IS NOT NULL
          OR json_type(payload_json, '$.worktreePath') = 'text' OR json_type(payload_json, '$.pullRequests') = 'array'
          OR json_type(payload_json, '$.delegatedFrom.authToken') IS NOT NULL`,
      );
    }
    if (names.has("orchestration_v2_projection_runs")) {
      db.exec(`INSERT INTO kin_replay_interruptions
        SELECT 'run', r.run_id, r.thread_id, r.status, NULL
        FROM orchestration_v2_projection_runs r
        WHERE r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
          OR (r.status = 'failed' AND r.ordinal = (SELECT max(m.ordinal)
              FROM orchestration_v2_projection_runs m WHERE m.thread_id = r.thread_id));`);
      run(
        "interrupted runs",
        `UPDATE orchestration_v2_projection_runs
        SET status='interrupted', completed_at = coalesce(completed_at, ?),
          payload_json = json_set(json_remove(payload_json, '$.delegatedCompletion.delivery'),
            '$.status', 'interrupted', '$.completedAt', COALESCE(json_extract(payload_json, '$.completedAt'), ?))
        WHERE run_id IN (SELECT id FROM kin_replay_interruptions WHERE kind='run')`,
        copyTime,
        copyTime,
      );
      run(
        "delegated completion recovery",
        `UPDATE orchestration_v2_projection_runs
        SET payload_json = json_remove(payload_json, '$.delegatedCompletion.delivery')
        WHERE json_type(payload_json, '$.delegatedCompletion.delivery') = 'object'`,
      );
    }
    for (const table of [
      "orchestration_v2_projection_runtime_requests",
      "orchestration_v2_projection_turn_items",
      "orchestration_v2_projection_subagents",
      "orchestration_v2_projection_run_attempts",
    ]) {
      const next = table.endsWith("runtime_requests") ? "cancelled" : "interrupted";
      if (names.has(table))
        run(
          table,
          `UPDATE ${identifier(table)}
          SET status = ?, payload_json = json_set(payload_json, '$.status', ?)
          WHERE status IN ('queued', 'preparing', 'starting', 'pending', 'running', 'waiting')`,
          next,
          next,
        );
    }
    db.exec(`INSERT INTO kin_replay_interruptions
      SELECT 'wakeup', wakeup_id, thread_id, status, NULL FROM kin_wakeups
      WHERE status = 'running' OR (status = 'failed' AND run_id IN
        (SELECT id FROM kin_replay_interruptions WHERE kind = 'run'));
    `);
    run(
      "interrupted wake-ups",
      `UPDATE kin_wakeups SET status='interrupted', ended_at=coalesce(ended_at, ?)
      WHERE wakeup_id IN (SELECT id FROM kin_replay_interruptions WHERE kind='wakeup')`,
      takenAt,
    );
    guarded(
      "kin_memory_labels",
      `UPDATE kin_memory_labels SET shared_content = NULL, suggested_content = NULL
      WHERE shared_content IS NOT NULL OR suggested_content IS NOT NULL`,
    );
    guarded(
      "kin_scheduled_memory",
      `UPDATE kin_scheduled_memory SET title = 'Scheduled item from memory', words = ''`,
    );
    guarded(
      "kin_scheduled_control",
      `UPDATE kin_scheduled_control SET waiting_fire = NULL, waiting_until = NULL
      WHERE waiting_fire IS NOT NULL OR waiting_until IS NOT NULL`,
    );
    for (const table of ["kin_schedules", "kin_scheduled_tasks"])
      guarded(
        table,
        `UPDATE ${identifier(table)} SET run_now_at = NULL WHERE run_now_at IS NOT NULL`,
      );
    if (columns(db, "kin_people").includes("github_login_pending"))
      run(
        "pending account claims",
        "UPDATE kin_people SET github_login_pending = NULL WHERE github_login_pending IS NOT NULL",
      );
    guarded(
      "kin_picture_settings",
      "UPDATE kin_picture_settings SET key_saved_at = NULL WHERE key_saved_at IS NOT NULL",
    );

    const migrationHistory = (table: string) =>
      db.prepare(`SELECT * FROM ${identifier(table)} ORDER BY migration_id`).all();
    db.exec(`CREATE TABLE kin_replay_seal (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), taken_at INTEGER NOT NULL,
      source_sha256 TEXT NOT NULL, import_commit TEXT NOT NULL, migration_history TEXT NOT NULL,
      high_water TEXT NOT NULL
    ) STRICT`);
    db.prepare("INSERT INTO kin_replay_seal VALUES (1, ?, ?, ?, ?, ?)").run(
      takenAt,
      hash,
      commit,
      JSON.stringify({
        server: migrationHistory("effect_sql_migrations"),
        kin: migrationHistory("kin_sql_migrations"),
      }),
      "{}",
    );
    const violation = db.prepare("PRAGMA foreign_key_check").get();
    if (violation !== undefined)
      throw new VerifyError(
        `Replay import left a foreign-key violation in ${String(violation.table)}.`,
      );
    db.exec("COMMIT");
    return operations;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function importSnapshot(snapshot: string, home: string) {
  const { source, takenAt, size } = rejectLiveSnapshot(snapshot);
  pathOutside(home, NodePath.dirname(home));
  NodeFS.mkdirSync(NodePath.dirname(home), { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(home, { mode: 0o700 });
  const destination = NodePath.join(home, BASELINE);
  try {
    const db = new (sqlite().DatabaseSync)(":memory:");
    try {
      const readOnly = new (sqlite().DatabaseSync)(source, { readOnly: true });
      let hash: string;
      try {
        hash = cloneInMemory(readOnly, db);
      } finally {
        readOnly.close();
      }
      const counts = stripAndStamp(db, takenAt, hash, gitHead());
      const partial = NodePath.join(home, "stamped.sqlite");
      db.prepare("VACUUM INTO ?").run(NodeURL.pathToFileURL(partial).href);
      const compacted = new (sqlite().DatabaseSync)(partial);
      try {
        const highWater = Object.fromEntries(
          tables(compacted)
            .filter(({ name, withoutRowid }) => keepsRows(name) && !withoutRowid)
            .map(({ name }) => [
              name,
              compacted.prepare(`SELECT MAX(rowid) AS high FROM ${identifier(name)}`).get()?.high,
            ]),
        );
        compacted
          .prepare("UPDATE kin_replay_seal SET high_water = ?")
          .run(JSON.stringify(highWater));
      } finally {
        compacted.close();
      }
      NodeFS.chmodSync(partial, 0o600);
      NodeFS.renameSync(partial, destination);
      return { sourceBytes: size, copyBytes: NodeFS.statSync(destination).size, counts };
    } finally {
      db.close();
    }
  } catch (error) {
    NodeFS.rmSync(home, { recursive: true, force: true });
    throw error;
  }
}
