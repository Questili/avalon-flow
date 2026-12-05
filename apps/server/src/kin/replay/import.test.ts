// @effect-diagnostics nodeBuiltinImport:off -- disposable SQLite snapshot fixtures.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";

import { runKinMigrations } from "../persistence/KinMigrations.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import {
  BASELINE,
  importSnapshot,
  verifyReplaySchema,
} from "../../../../../scripts/kin-verify/replayImport.ts";
import { recordedMoments } from "../../../../../scripts/kin-verify/replayMoments.ts";
import { emptyKinTables, keepsRows } from "../../../../../scripts/kin-verify/replayPolicy.ts";

const at = "2026-12-05T12:00:00.000Z";
const original = Effect.fn("ReplayImport.fixture")(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-replay-import-"))),
    (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
  );
  const source = NodePath.join(dir, "snapshot.sqlite");
  yield* Effect.gen(function* () {
    yield* runKinMigrations();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`VACUUM INTO ${source}`;
  }).pipe(Effect.provide(Sqlite.layerMemory));
  return { dir, source };
});

const seed = (db: NodeSqlite.DatabaseSync) => {
  db.exec(`
    PRAGMA journal_mode = WAL;
    INSERT INTO kin_orgs (org_id,name,created_at) VALUES ('kin-default','Invented Co','${at}');
    INSERT INTO kin_people (person_id,org_id,handle,display_name,created_at,access)
      VALUES ('kin-default-owner','kin-default','owner','Fixture Owner','${at}','owner');
    INSERT INTO auth_pairing_links (id,credential,method,scopes,subject,created_at,expires_at)
      VALUES ('fixture','fake-pair-credential','local','[]','fixture','${at}','${at}');
    INSERT INTO kin_tasks_keys (session_id,org_id,person_id,label,created_at,expires_at)
      VALUES ('fixture','kin-default','kin-default-owner','invented key',1,2);
    INSERT INTO kin_push_devices (org_id, token, person_id, platform, aps_environment, session_id, created_at, updated_at)
      VALUES ('kin-default','fake-push-token','kin-default-owner','ios','development','fixture',1,2);
    INSERT INTO kin_memory_labels (org_id,item_id,shared_content,suggested_content)
      VALUES ('kin-default','item-fixture','invented shared memory','invented suggested memory');
    INSERT INTO kin_agents (agent_id,org_id,display_name,role,owner_person_id,created_at)
      VALUES ('lead','kin-default','Fixture Lead','lead','kin-default-owner','${at}');
    INSERT INTO kin_chats (chat_id,org_id,kind,last_seq,created_at,lead_agent_id)
      VALUES ('chat','kin-default','team_group',0,'${at}','lead');
    INSERT INTO kin_leads (agent_id,org_id,name,level_since,models_json,worker_projects_json,owner_chat_id)
      VALUES ('lead','kin-default','Fixture Lead',0,'{}','[]','chat');
    INSERT INTO kin_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,held_at,deliver_at)
      VALUES ('hold','kin-default','chat','kin-default-owner','text','invented private body','owner_only',100,200);
    INSERT INTO kin_gate_hits (at,rule,attempted,place,org_id,person_id)
      VALUES (50,'fixture-rule','invented private attempt','chat','kin-default','kin-default-owner');
  `);
  for (const status of ["failed", "running", "completed"]) {
    const id = `thread-${status}`;
    const run = `run-${status}`;
    if (status !== "completed")
      db.prepare(
        "INSERT INTO kin_agent_threads (thread_id,org_id,agent_id,started_at) VALUES (?, 'kin-default', 'lead', ?)",
      ).run(id, at);
    db.prepare(`
      INSERT INTO orchestration_v2_projection_threads
        (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
      VALUES (?, 'fixture-project', 'Fixture', 'fixture', 'read-only', 'default', ?, ?, ?)`).run(
      id,
      at,
      at,
      JSON.stringify({
        worktreePath: "/fixture/path",
        limitRecovery: { reason: "fixture" },
        pullRequests: [{ url: "https://git.example/pull/1", watch: true }],
      }),
    );
    db.prepare(`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json) VALUES (?,?,1,'fixture',?,?,?)`).run(
      run,
      id,
      status,
      at,
      JSON.stringify({ status }),
    );
    if (status !== "completed")
      db.prepare(`INSERT INTO kin_wakeups
      (wakeup_id,org_id,agent_id,thread_id,run_id,model,started_at,status,event_ids)
      VALUES (?, 'kin-default', 'lead', ?, ?, 'fixture', 100, ?, '[]')`).run(
        `wake-${status}`,
        id,
        run,
        status,
      );
  }
};

describe("sealed replay import", () => {
  it.effect(
    "copies committed WAL pages without writing the source and strips known credential stores",
    () =>
      Effect.gen(function* () {
        const { dir, source } = yield* original();
        const db = new NodeSqlite.DatabaseSync(source);
        try {
          seed(db);
          const home = NodePath.join(dir, "sealed");
          const result = importSnapshot(source, home);
          expect(result.counts.auth_pairing_links).toBe(1);
          expect(result.counts.kin_push_devices).toBe(1);
          expect(result.counts.kin_tasks_keys).toBe(1);
          expect(result.counts.kin_memory_labels).toBe(1);
          expect(db.prepare("SELECT credential FROM auth_pairing_links").get()?.credential).toBe(
            "fake-pair-credential",
          );
          expect(
            db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kin_replay_seal'").get(),
          ).toBeUndefined();
          const imported = new NodeSqlite.DatabaseSync(NodePath.join(home, BASELINE), {
            readOnly: true,
          });
          try {
            verifyReplaySchema(imported);
            const tables = imported
              .prepare(
                "SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' ORDER BY name",
              )
              .all();
            for (const { name } of tables) {
              const table = String(name);
              if (keepsRows(table) || table.startsWith("sqlite_")) continue;
              expect(imported.prepare(`SELECT count(*) AS n FROM "${table}"`).get()?.n, table).toBe(
                0,
              );
            }
            for (const name of emptyKinTables) expect(keepsRows(name)).toBe(false);
            expect(
              imported
                .prepare("SELECT shared_content,suggested_content FROM kin_memory_labels")
                .get(),
            ).toEqual({ shared_content: null, suggested_content: null });
            expect(
              imported
                .prepare(
                  "SELECT thread_id,status FROM orchestration_v2_projection_runs ORDER BY run_id",
                )
                .all(),
            ).toEqual([
              { thread_id: "thread-failed", status: "interrupted" },
              { thread_id: "thread-running", status: "interrupted" },
            ]);
            expect(
              imported
                .prepare(
                  "SELECT original_status FROM kin_replay_interruptions WHERE kind='run' ORDER BY id",
                )
                .all(),
            ).toEqual([{ original_status: "failed" }, { original_status: "running" }]);
            expect(
              imported
                .prepare(`SELECT json_extract(payload_json, '$.worktreePath') AS path,
          json_extract(payload_json, '$.limitRecovery') AS recovery, json_extract(payload_json, '$.pullRequests[0].watch') AS watch
          FROM orchestration_v2_projection_threads ORDER BY thread_id`)
                .all(),
            ).toEqual(
              Array.from({ length: 2 }, () => ({ path: null, recovery: null, watch: null })),
            );
            const moments = recordedMoments(imported, "kin-default");
            expect(moments.map((m) => m.kind)).toEqual(["refusal", "held", "turn", "turn"]);
            expect(JSON.stringify(moments)).not.toContain("invented private");
          } finally {
            imported.close();
          }
        } finally {
          db.close();
        }
      }),
  );

  it.effect("refuses an unreviewed retained column before publishing any replay data", () =>
    Effect.gen(function* () {
      const { dir, source } = yield* original();
      const db = new NodeSqlite.DatabaseSync(source);
      try {
        db.exec("ALTER TABLE kin_people ADD COLUMN new_integration_credential TEXT");
      } finally {
        db.close();
      }
      const home = NodePath.join(dir, "sealed");
      expect(() => importSnapshot(source, home)).toThrow("new_integration_credential");
      expect(NodeFS.existsSync(home)).toBe(false);
    }),
  );
});
