import { ChildProcessSpawner } from "effect/process";
import { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";
import { KinConnections } from "../connections/ConnectionsService.ts";
import { KinGitHubLogin } from "../connections/GitHubLogin.ts";
import { KinGitHubApi, sendReview } from "../github/GitHubWatch.ts";
import { KinSocial } from "../social/SocialService.ts";
import { KinIssuedTokens, make as issuedTokens } from "../mcp/KinIssuedTokens.ts";
import { UsageService } from "../../usage/UsageService.ts";
import { KinGitHubHook } from "../github/appHook.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { ScheduledTaskService } from "../../scheduledTasks/ScheduledTaskService.ts";
import { KinSchedules } from "../triggers/kinSchedules.ts";
import * as HttpClient from "effect/http/HttpClient";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import * as Stream from "effect/Stream";
import { VcsProcess } from "../../vcs/VcsProcess.ts";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import { ServerConfig, layerTest } from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { layerTest as settings } from "../../serverSettings.ts";
import { ServerActivation } from "../../serverActivation.ts";
import * as KinAttachmentStore from "../chat/KinAttachmentStore.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayerWithDatabase } from "../chat/WakeupAuthority.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { KinServer } from "../KinServer.ts";
import * as Kin from "../layer.ts";
import * as Lead from "../lead/layer.ts";
import { KinBoot } from "../lead/sessionCarry.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as OfflineCatchUp from "../host/offlineCatchUp.ts";
import * as ReferenceRates from "../work/referenceRates.ts";
import { KinSealed } from "./sealed.ts";

const now = Date.parse("2026-12-05T12:00:00.000Z");
const old = now - 100 * 86_400_000;
const at = "2026-08-27T12:00:00.000Z";
const org = "kin-default";
const owner = "kin-default-owner";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${org}, 'Paper Kite', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id,org_id,handle,display_name,created_at,access)
    VALUES (${owner}, ${org}, 'owner', 'Fixture Owner', ${at}, 'owner')`;
  yield* sql`INSERT INTO kin_agents (agent_id,org_id,display_name,role,owner_person_id,created_at)
    VALUES ('lead', ${org}, 'Fixture Lead', 'lead', ${owner}, ${at})`;
  yield* sql`INSERT INTO kin_chats (chat_id,org_id,kind,last_seq,created_at,lead_agent_id)
    VALUES ('chat', ${org}, 'team_group', 0, ${at}, 'lead')`;
  yield* sql`INSERT INTO kin_leads (agent_id,org_id,name,level_since,models_json,worker_projects_json,owner_chat_id)
    VALUES ('lead', ${org}, 'Fixture Lead', 0, '{}', '[]', 'chat')`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id,org_id,agent_id,model,started_at,ended_at,status,event_ids)
    VALUES ('old', ${org}, 'lead', 'fixture', ${old}, ${old}, 'failed', '[]'),
      ('cut', ${org}, 'lead', 'fixture', ${now - 1000}, NULL, 'running', '[]')`;
  yield* sql`INSERT INTO kin_lead_tool_calls VALUES (${org}, 'old', 'old-call', 'fixture-hash')`;
  yield* sql`INSERT INTO kin_events (event_id,org_id,agent_id,tag,priority,json,received_at,queued_at)
    VALUES ('due-turn', ${org}, 'lead', 'routine', 'P1',
      ${JSON.stringify({
        _tag: "routine",
        orgId: org,
        agentId: "lead",
        eventId: "due-turn",
        routine: "owner_check",
        receivedAt: "2026-12-05T11:59:59.000Z",
        dedupeKey: null,
        provenance: { _tag: "system" },
      })},
      ${now - 1000}, ${now - 1000})`;
  yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id)
    VALUES (${old}, 'fixture', 'fixture', 'fixture', ${org})`;
  yield* sql`INSERT INTO kin_org_state (org_id,last_alive_at) VALUES (${org}, ${old})`;
  yield* sql`INSERT INTO kin_deferral_runs VALUES (${org}, 'due-deferral', 'pending', ${now - 1}, 'remind', '{}', ${now})`;
  yield* sql`INSERT INTO kin_triggers (trigger_id,org_id,subject_json,schedule_json,time_zone,enabled,next_run_at,created_at,updated_at)
    VALUES ('due-reminder', ${org}, '{}', '{}', 'UTC', 1, ${now - 1}, ${old}, ${old})`;
  yield* sql`INSERT INTO kin_trigger_inbox (fire_id,org_id,payload_json,received_at,consumed_at)
    VALUES ('consumed', ${org}, '{}', ${old}, ${old}), ('queued', ${org}, '{}', ${now}, NULL)`;
  yield* sql`INSERT INTO kin_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,held_at,deliver_at)
    VALUES ('due-hold', ${org}, 'chat', ${owner}, 'text', 'Invented hold', 'owner_only', ${old}, ${now - 1})`;
  yield* sql`INSERT INTO kin_github_watch (org_id,login,started_at,next_at,since_at)
    VALUES (${org}, 'fixture', ${old}, ${now - 1}, ${old})`;
  yield* sql`INSERT INTO kin_push_sent (org_id,person_id,topic,sent_at)
    VALUES (${org}, ${owner}, 'old-topic', ${old})`;
  yield* sql`INSERT INTO kin_connections (org_id,connection_id,label,kind,url_host,auth,reach,state,created_at,updated_at)
    VALUES (${org}, 'invented-mail', 'Fixture Mail', 'builtin', 'mail.example', 'oauth', 'closed', 'needs_sign_in', ${old}, ${old})`;
  yield* sql`INSERT INTO kin_connection_asks (org_id,ask_id,connection_id,tool_name,pin_digest,payload_json,agent_id,wakeup_id,chat_id,state,proposed_at,decided_at)
    VALUES (${org}, 'send-interrupted', 'invented-mail', 'send', 'fixture-hash', '{}', 'lead', 'old', 'chat', 'sending', ${old}, ${old})`;
  yield* sql`INSERT INTO kin_connection_calls (org_id,call_id,tool_name,agent_id,wakeup_id,status,created_at)
    VALUES (${org}, 'old-connection-call', 'fixture', 'lead', 'old', 'ok', ${old})`;
  yield* sql`INSERT INTO kin_connection_turn_spend (org_id,wakeup_id,calls,chars,last_reserved,updated_at)
    VALUES (${org}, 'old', 1, 1, 0, ${old})`;
  yield* sql`INSERT INTO kin_files (org_id,file_id,serial,kind,parent_id,name,name_key,disk_name,disk_key,created_at,changed_at,changed_by_kind,trashed_at,trashed_by_kind)
    VALUES (${org}, 'trash-file',1,'file','root','old.txt','old.txt','old.txt','old.txt',${old},${old},'system',${old},'system')`;
  yield* sql`INSERT INTO kin_social_posts (org_id,post_id,kind,caption,at_ms,state,agent_id,created_at,updated_at)
    VALUES (${org}, 'due-post', 'post', 'Invented post', ${old}, 'scheduling', 'lead', ${old}, ${old})`;
});

// Loops on, so the seal alone is what stops retention and the daily sweeps.
const database = KinPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer({ backgroundLoops: true })),
);
const seeded = Layer.effectDiscard(seed).pipe(
  Layer.provideMerge(authorityLayerWithDatabase(database)),
);
const host = Layer.effect(
  ServerConfig,
  Effect.map(ServerConfig, (config) => ({ ...config, devUrl: new URL("http://localhost:54321") })),
).pipe(Layer.provide(layerTest("/private/tmp", { prefix: "kin-replay-due-" })));
const realKin = Kin.layer.pipe(
  Layer.provideMerge(KinAttachmentStore.layer),
  Layer.provideMerge(DocumentText.layer),
  Layer.provideMerge(host),
  Layer.provideMerge(environment),
  Layer.provideMerge(seeded),
  Layer.provideMerge(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
  Layer.provideMerge(settings()),
  Layer.provide(Layer.succeed(ReferenceRates.HostFetches, true)),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
);

const evidence = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.forEach(
    [
      "kin_wakeups",
      "kin_events",
      "kin_lead_tool_calls",
      "kin_gate_hits",
      "kin_org_state",
      "kin_offline_skips",
      "kin_deferral_runs",
      "kin_triggers",
      "kin_trigger_inbox",
      "kin_held_posts",
      "kin_github_watch",
      "kin_push_sent",
      "kin_social_posts",
      "kin_messages",
      "kin_records",
      "kin_files",
      "kin_connection_asks",
      "kin_connection_calls",
      "orchestration_v2_projection_runs",
      "kin_connection_turn_spend",
    ],
    (table) => sql.unsafe(`SELECT * FROM ${table} ORDER BY rowid`),
  );
});

it.effect("keeps overdue work, queued turns and expired history after eight days sealed", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const activate = yield* Deferred.make<void>();
    const activated = yield* Deferred.make<void>();
    const spawns: Array<string> = [];
    const outbound: Array<string> = [];
    const sources = new Set<string>();
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        if (span.name === "WakeupRunner.start") outbound.push("wakeup runner");
        if (span.name === "KinLead.activate") {
          const end = span.end.bind(span);
          span.end = (...args) => {
            end(...args);
            Deferred.doneUnsafe(activated, Effect.void);
          };
        }
        return span;
      },
    });
    const log = Logger.make(({ message }) => {
      if (!Array.isArray(message) || message[0] !== "Replay did not register scheduler source")
        return;
      const details: unknown = message[1];
      if (
        details !== null &&
        typeof details === "object" &&
        "source" in details &&
        typeof details.source === "string"
      )
        sources.add(details.source);
    });
    const noGit = Layer.succeed(VcsProcess, {
      run: ({ command }) =>
        Effect.sync(() => {
          spawns.push(command);
          return {
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: "",
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          };
        }),
    });
    yield* Effect.gen(function* () {
      const kin = yield* KinServer;
      if (Option.isNone(kin.services)) return yield* Effect.die("Kin did not start");
      const before = yield* evidence;
      assert.strictEqual(before[0]?.length, 2);
      assert.strictEqual(before[2]?.length, 1, "retention was already scheduled during start");
      assert.strictEqual(before.at(-1)?.length, 1, "the connection prune ran during start");
      const services = kin.services.value;
      const orgId = KinOrgId.make(org);
      const people = [{ _tag: "person" as const, orgId, personId: KinPersonId.make(owner) }];
      assert.deepEqual(
        yield* Context.get(services, KinConnections).sendAsk(orgId, "send-interrupted"),
        { state: "failed", reason: "Sending is off in a sealed replay." },
      );
      const social = Context.get(services, KinSocial);
      assert.include(
        (yield* Effect.flip(
          social.check(people, { orgId, kind: "own", key: Redacted.make("fixture") }),
        )).message,
        "off in a sealed replay",
      );
      yield* social.runDue;
      assert.include(
        (yield* Effect.flip(Context.get(services, KinGitHubLogin).start(people, { orgId })))
          .message,
        "off in a sealed replay",
      );
      assert.isUndefined(
        yield* sendReview(
          { orgId, agentId: "lead" },
          { repo: "fixture/review", number: 1, body: "Invented review" },
        ).pipe(
          Effect.provide(
            Layer.mock(KinGitHubApi)({
              connected: () => Effect.die("Replay opened the review connection"),
            }),
          ),
          Effect.provideService(KinConnections, Context.get(services, KinConnections)),
          Effect.provideService(KinGitHubLogin, Context.get(services, KinGitHubLogin)),
        ),
      );
      yield* Layer.build(
        Lead.layer.pipe(
          Layer.provide(Layer.mock(ThreadManagementService)({ streamDomainEvents: Stream.empty })),
          Layer.provide(
            Layer.mock(ThreadLaunchService)({
              launch: () =>
                Effect.sync(() => outbound.push("launch")).pipe(
                  Effect.andThen(Effect.die("Replay started a thread")),
                ),
            }),
          ),
          Layer.provide(Layer.succeed(KinBoot, "replay-test")),
          Layer.provide(Layer.mock(ProjectService)({})),
          Layer.provide(Layer.mock(KinSchedules)({})),
          Layer.provide(
            Layer.effect(KinIssuedTokens, issuedTokens.pipe(Effect.map(({ service }) => service))),
          ),
          Layer.provide(Layer.mock(UsageService)({})),
          Layer.provide(
            Layer.mock(KinGitHubHook)({
              serve: () =>
                Effect.sync(() => outbound.push("GitHub hook")).pipe(Effect.andThen(Effect.never)),
              tick: () =>
                Effect.sync(() => {
                  outbound.push("GitHub hook tick");
                }),
            }),
          ),
          Layer.provide(Layer.mock(ScheduledTaskService)({})),
          Layer.provide(MemoryConfig.layer([])),
          Layer.provide(OfflineCatchUp.layer),
          Layer.provide(Layer.succeedContext(kin.services.value)),
        ),
      );
      yield* Deferred.succeed(activate, undefined);
      yield* Deferred.await(activated);
      assert.notInclude(outbound, "wakeup runner", "the sealed turn engine started");
      yield* TestClock.adjust("8 days");
      assert.sameMembers(
        [...sources],
        [
          "kin-arrivals",
          "kin-bills",
          "kin-cache-daily",
          "kin-deferral-sweep",
          "kin-github-hook",
          "kin-github-watch",
          "kin-handler",
          "kin-host-backup",
          "kin-lead-deliveries",
          "kin-mail-gaps",
          "kin-memory-maintenance",
          "kin-pulse",
          "kin-pulse-outside",
          "kin-recommend",
          "kin-running-spend",
          "kin-scheduled-tasks",
          "kin-sent-look",
          "kin-session-upkeep",
          "kin-triggers",
          "kin-watch-rounds",
          "kin-watchdogs",
        ],
      );
      assert.deepEqual(yield* evidence, before);
      assert.deepEqual(spawns, []);
      assert.deepEqual(outbound, []);
    }).pipe(
      Effect.provide(realKin.pipe(Layer.provideMerge(Layer.merge(Logger.layer([log]), noGit)))),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => outbound.push(request.url)).pipe(
            Effect.andThen(Effect.die("Replay sent HTTP")),
          ),
        ),
      ),
      Effect.provideService(ServerActivation, Deferred.await(activate)),
      Effect.provideService(KinSealed, { takenAt: now }),
      Effect.withTracer(tracer),
    );
  }),
);
