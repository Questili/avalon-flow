// oxlint-disable effecttsgo/node-builtin-import -- disposable SQLite snapshot fixtures.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { KinOrgId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { Scheduler } from "../../scheduling/Scheduler.ts";
import * as Queue from "../lead/KinEventQueue.ts";
import { duePosts } from "../social/rows.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import * as TriggerInbox from "../triggers/KinTriggerInbox.ts";
import * as TriggerScheduler from "../triggers/KinTriggerScheduler.ts";
import * as TriggerStore from "../triggers/KinTriggerStore.ts";

import { seedMigratedSqliteFile } from "../persistence/migratedSqlite.testkit.ts";
import {
  BASELINE,
  importSnapshot,
  verifyReplaySchema,
} from "../../../../../scripts/kin-verify/replayImport.ts";
import { recordedMoments } from "../../../../../scripts/kin-verify/replayMoments.ts";
import { emptyKinTables, keepsRows } from "../../../../../scripts/kin-verify/replayPolicy.ts";
import { KinSealed } from "./sealed.ts";

const at = "2026-12-05T12:00:00.000Z";
const original = Effect.fn("ReplayImport.fixture")(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-replay-import-"))),
    (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
  );
  const source = NodePath.join(dir, "snapshot.sqlite");
  yield* seedMigratedSqliteFile(source);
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
    INSERT INTO kin_gate_hits (at,rule,attempted,place,org_id,person_id,chat_id,detail,release_at)
      VALUES (50,'hold.quiet','invented private attempt','chat','kin-default','kin-default-owner',
        'chat','silent',200);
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
  it.effect("parks copied backlog before any seal-aware service runs", () =>
    Effect.gen(function* () {
      const { dir, source } = yield* original();
      using db = new NodeSqlite.DatabaseSync(source);
      seed(db);
      db.exec(`
        INSERT INTO kin_org_state (org_id,last_alive_at,offline_notices_json)
          VALUES ('kin-default',100,'[{"from":50,"to":100}]');
        INSERT INTO kin_events (event_id,org_id,agent_id,tag,priority,json,received_at,queued_at,why_wakeup_id)
          VALUES ('queued','kin-default','lead','routine','P1','{}',100,100,'wake-running');
        INSERT INTO kin_push_outcomes (at,org_id,person_id,chat_id,platform,outcome,reason)
          VALUES (100,'kin-default','kin-default-owner','chat','ios','suppressed','watching_chat');
        INSERT INTO kin_triggers (trigger_id,org_id,subject_json,schedule_json,time_zone,enabled,next_run_at,created_at,updated_at)
          VALUES ('due','kin-default','{"type":"routine","routine":"owner_check"}',
            '{"type":"once","at":"1970-01-01T00:00:00.200Z"}','UTC',1,200,100,100);
        INSERT INTO kin_trigger_inbox (fire_id,org_id,payload_json,received_at)
          VALUES ('inbox','kin-default','{}',100);
        INSERT INTO kin_deferral_runs VALUES ('kin-default','deferral','armed',200,'remind','{}',100);
        INSERT INTO kin_lead_deliveries (org_id,event_id,kind,agent_id,chat_id,widget_id,widget_type,state_json,fallback_body,deadline_at,status,created_at,updated_at)
          VALUES ('kin-default','queued','reminder','lead','chat','widget','reminder','{}','fixture',200,'pending',100,100);
        INSERT INTO kin_pending_actions (action_id,org_id,idempotency_key,kind,target_json,resolved_json,target_digest,nonce,revision,reason,requested_by_agent_id,requested_by_thread_id,provenance_json,required_approvers_json,state,created_at,updated_at,expires_at)
          VALUES ('approval','kin-default','key','fixture','{}','{}','hash','fixture',0,'fixture','lead','thread-running','{}','[]','approved',100,100,200);
        INSERT INTO kin_social_posts (org_id,post_id,kind,caption,at_ms,state,agent_id,created_at,updated_at)
          VALUES ('kin-default','post','post','Fixture post',200,'scheduling','lead',100,100);
      `);
      const home = NodePath.join(dir, "sealed");
      importSnapshot(source, home);
      using imported = new NodeSqlite.DatabaseSync(NodePath.join(home, BASELINE), {
        readOnly: true,
      });
      for (const sql of [
        "SELECT 1 FROM kin_events WHERE state IN ('queued','claimed')",
        "SELECT 1 FROM kin_triggers WHERE enabled=1 OR next_run_at IS NOT NULL",
        "SELECT 1 FROM kin_trigger_inbox WHERE consumed_at IS NULL",
        "SELECT 1 FROM kin_deferral_runs WHERE state IN ('armed','pending','snoozed','started')",
        "SELECT 1 FROM kin_lead_deliveries WHERE status='pending'",
        "SELECT 1 FROM kin_held_posts WHERE delivered_at IS NULL",
        "SELECT 1 FROM kin_pending_actions WHERE state IN ('awaiting_approval','approved','executing')",
        "SELECT 1 FROM kin_social_posts WHERE state IN ('scheduling','scheduled','undoing')",
        "SELECT 1 FROM kin_org_state WHERE offline_notices_json <> '[]' OR last_alive_at IS NOT NULL",
      ])
        expect(imported.prepare(sql).all(), sql).toEqual([]);
      expect(
        recordedMoments(imported, "kin-default").find((moment) => moment.ref === "hold"),
      ).toMatchObject({ kind: "held", code: "sealed_at_import" });
      expect(
        imported.prepare("SELECT why_wakeup_id FROM kin_events WHERE event_id='queued'").get(),
      ).toEqual({ why_wakeup_id: "wake-running" });
      expect(imported.prepare("SELECT outcome,reason FROM kin_push_outcomes").all()).toEqual([
        { outcome: "suppressed", reason: "watching_chat" },
      ]);
      expect(imported.prepare("SELECT state_reason FROM kin_pending_actions").get()).toEqual({
        state_reason: "sealed_at_import",
      });
      const unexpectedDelivery = () => Effect.die("An old-style consumer acted on copied backlog");
      yield* Effect.gen(function* () {
        const now = Date.parse(at) + 86_400_000;
        yield* TestClock.setTime(now);
        const orgId = KinOrgId.make("kin-default");
        yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
        expect(yield* (yield* Queue.KinEventQueue).readyLeads(orgId)).toEqual([]);
        expect(yield* (yield* TriggerInbox.KinTriggerInbox).listPending(orgId)).toEqual([]);
        expect(yield* duePosts(now)).toEqual([]);
        expect(
          yield* deliverHeld(
            orgId,
            { notice: unexpectedDelivery, dismissArrival: unexpectedDelivery },
            { notify: unexpectedDelivery },
          ),
        ).toBe(0);
        const sql = yield* SqlClient.SqlClient;
        expect(yield* sql`SELECT fire_id FROM kin_trigger_fires`).toEqual([]);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TriggerScheduler.layer.pipe(Layer.provide(TriggerStore.layer)),
            TriggerInbox.layer,
            Queue.layer,
          ),
        ),
        Effect.provideService(Scheduler, { register: () => Effect.void }),
        Effect.provideService(KinSealed, null),
        Effect.provide(NodeSqliteClient.layer({ filename: NodePath.join(home, BASELINE) })),
      );
    }),
  );

  it.effect("uses the newest recorded activity, not the snapshot file's transfer time", () =>
    Effect.gen(function* () {
      const { dir, source } = yield* original();
      {
        using db = new NodeSqlite.DatabaseSync(source);
        seed(db);
        db.prepare("INSERT INTO kin_org_state (org_id,last_alive_at) VALUES ('kin-default',?)").run(
          Date.parse("2026-12-05T13:00:05.678Z"),
        );
      }
      const transfer = Date.parse("2026-12-06") / 1000;
      NodeFS.utimesSync(source, transfer, transfer);
      const home = NodePath.join(dir, "sealed");
      importSnapshot(source, home);
      using imported = new NodeSqlite.DatabaseSync(NodePath.join(home, BASELINE), {
        readOnly: true,
      });
      expect(imported.prepare("SELECT taken_at FROM kin_replay_seal").get()).toEqual({
        taken_at: Date.parse("2026-12-05T13:00:05.678Z"),
      });
    }),
  );

  it.effect(
    "copies committed WAL pages without writing the source and strips known credential stores",
    () =>
      Effect.gen(function* () {
        const { dir, source } = yield* original();
        const db = new NodeSqlite.DatabaseSync(source);
        try {
          seed(db);
          db.exec(`
            INSERT INTO kin_host_status (org_id, area, source, state, episode, since_at, checked_at, sentence)
            VALUES ('kin-default', 'disk_space', '', 'needs_attention', '', 1, 2, 'Fixture host warning.')
          `);
          const home = NodePath.join(dir, "sealed");
          const result = importSnapshot(source, home);
          expect(result.counts.auth_pairing_links).toBe(1);
          expect(result.counts.kin_push_devices).toBe(1);
          expect(result.counts.kin_tasks_keys).toBe(1);
          expect(result.counts.kin_host_status).toBe(1);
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
            expect(
              imported.prepare("SELECT chat_id, detail, release_at FROM kin_gate_hits").get(),
            ).toEqual({ chat_id: "chat", detail: "silent", release_at: 200 });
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

  it.effect.each([
    [
      "ALTER TABLE kin_people ADD COLUMN new_integration_credential TEXT",
      "new_integration_credential",
    ],
    ["ALTER TABLE auth_sessions ADD COLUMN future_session_data TEXT", "future_session_data"],
    ["ALTER TABLE kin_push_outcomes ADD COLUMN provider_payload TEXT", "provider_payload"],
    ["ALTER TABLE kin_gate_hits ADD COLUMN tool_arguments TEXT", "tool_arguments"],
    ["ALTER TABLE kin_host_status ADD COLUMN future_host_details TEXT", "future_host_details"],
    ["CREATE TABLE future_work (id TEXT PRIMARY KEY)", "table future_work"],
  ] as const)("refuses unreviewed snapshot schema (%s) before publishing", ([statement, refused]) =>
    Effect.gen(function* () {
      const { dir, source } = yield* original();
      const db = new NodeSqlite.DatabaseSync(source);
      try {
        db.exec(statement);
      } finally {
        db.close();
      }
      const home = NodePath.join(dir, "sealed");
      expect(() => importSnapshot(source, home)).toThrow(refused);
      expect(NodeFS.existsSync(home)).toBe(false);
    }),
  );

  it.effect.each([false, true])(
    "keeps only inert schedule history and strips optional login claims (%s)",
    (hasPending) =>
      Effect.gen(function* () {
        const { dir, source } = yield* original();
        using db = new NodeSqlite.DatabaseSync(source);
        seed(db);
        const pendingExists =
          db
            .prepare(
              "SELECT 1 FROM pragma_table_info('kin_people') WHERE name='github_login_pending'",
            )
            .get() !== undefined;
        if (hasPending && !pendingExists)
          db.exec("ALTER TABLE kin_people ADD COLUMN github_login_pending TEXT");
        if (!hasPending && pendingExists)
          db.exec("ALTER TABLE kin_people DROP COLUMN github_login_pending");
        if (hasPending) db.exec("UPDATE kin_people SET github_login_pending = 'fixture-claim'");
        db.exec(`
        INSERT INTO kin_scheduled_memory VALUES ('kin-default','schedule:note','note','kin-default-owner','chat','fixture memory title','fixture memory text');
        INSERT INTO kin_scheduled_control (org_id,id,paused_at,waiting_fire,waiting_until)
          VALUES ('kin-default','schedule:note',1,'fixture-fire',100);
        INSERT INTO kin_scheduled_results VALUES ('kin-default','schedule:note','past-fire',1,NULL,0);
        INSERT INTO kin_scheduled_admissions VALUES ('kin-default','past-fire','kin-default-owner','2026-12-05');
        INSERT INTO kin_schedules (task_id,org_id,schedule_id,agent_id,chat_id,source_event,
          said_by,audience,content_sha256,inbox_thread_id,run_now_at,created_at,updated_at,scheduled_zone)
          VALUES ('fixture-task','kin-default','native-item','lead','chat','original-event',
            'kin-default-owner','owner_only','fixture-digest','fixture-inbox',1,1,1,'UTC');
        INSERT INTO scheduled_tasks (task_id,title,prompt,enabled,schedule_json,project_id,
          workspace_strategy_json,model_selection_json,runtime_mode,interaction_mode,created_by,
          creation_source,created_at,updated_at,next_run_at,last_run_status,run_count,webhook_secret,webhook_token,gate_script)
        VALUES ('fixture-task','Native agenda','fixture prompt',1,'{"type":"fixed_time","timeOfDay":"12:00"}',
          'fixture-project','{}','{}','read-only','default','fixture','web','${at}','${at}',
          '${at}','never',0,'fixture-signing-secret','fixture-route-token','fixture-gate-script');
      `);
        const home = NodePath.join(dir, "sealed");
        importSnapshot(source, home);
        using imported = new NodeSqlite.DatabaseSync(NodePath.join(home, BASELINE), {
          readOnly: true,
        });
        expect(imported.prepare("SELECT * FROM kin_replay_native_schedules").all()).toEqual([
          {
            task_id: "fixture-task",
            title: "Native agenda",
            enabled: 1,
            schedule_json: '{"type":"fixed_time","timeOfDay":"12:00"}',
            next_run_at: at,
            last_run_at: null,
            prompt: "",
          },
        ]);
        expect(imported.prepare("SELECT * FROM scheduled_tasks").all()).toEqual([]);
        expect(
          imported.prepare("SELECT scheduled_zone,run_now_at FROM kin_schedules").get(),
        ).toEqual({ scheduled_zone: "UTC", run_now_at: null });
        expect(imported.prepare("SELECT title,words FROM kin_scheduled_memory").get()).toEqual({
          title: "Scheduled item from memory",
          words: "",
        });
        expect(
          imported
            .prepare("SELECT paused_at,waiting_until,waiting_fire FROM kin_scheduled_control")
            .get(),
        ).toEqual({ paused_at: 1, waiting_until: null, waiting_fire: null });
        expect(imported.prepare("SELECT fire_id FROM kin_scheduled_results").get()?.fire_id).toBe(
          "past-fire",
        );
        expect(imported.prepare("SELECT * FROM kin_scheduled_admissions").all()).toEqual([]);
        if (hasPending)
          expect(
            imported.prepare("SELECT github_login_pending AS pending FROM kin_people").get()
              ?.pending,
          ).toBeNull();
      }),
  );
});
