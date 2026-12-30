// oxlint-disable effecttsgo/node-builtin-import -- one test reads the upstream toolkits folder by name.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { nudgeMessageId, steerMessageId } from "../chat/AvalonIdentity.ts";
import {
  authorityLayer,
  authorityLayerWithDatabase,
  startWakeupRun,
} from "../chat/WakeupAuthority.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { reserveLeft } from "../pulse/leftForCheckIn.ts";
import { answeredEventId } from "../questions/approval.ts";
import { companyWork, fullSessionRefusal, visibleOnAvalonEndpoint } from "./AgentSession.ts";
import { isWebOnlyStamp, markOutside, outsideRead, outsideStamp } from "./OutsideContent.ts";
import { isT3Tool } from "./t3Calls.ts";
import { SESSION_REFUSAL } from "./Audience.ts";
import { approvedWakeup, ownerOnlyWakeup } from "./Audience.testkit.ts";

const orgId = AvalonOrgId.make("org-ambermill");
const agentId = AvalonAgentId.make("chief-of-staff");
const lead = ThreadId.make(`${STORED_ID.prefix}chief-of-staff`);

const delegation = Effect.fn("test.delegation")(function* (
  parent: string,
  run: string,
  child: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
      parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
    VALUES (${`task:${child}`}, ${parent}, ${run}, 'node', 'codex', ${child}, 'app_owned',
      'running', '', '{}')`;
});
const chain = Effect.fn("test.chain")(function* (root: string, run: string, prefix: string) {
  let parent = root;
  for (let depth = 1; depth <= 9; depth++) {
    yield* delegation(parent, depth === 1 ? run : `${prefix}-run-${depth}`, `${prefix}-${depth}`);
    parent = `${prefix}-${depth}`;
  }
  return ThreadId.make(parent);
});
const turnOf = (threadId: string) =>
  companyWork(ThreadId.make(threadId)).pipe(Effect.map(({ turn }) => turn?.wakeupId));

it.effect.each(["steer", "nudge"] as const)(
  "a task follows its asking run's wake-up provenance (%s)",
  (kind) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const wakeupId = AvalonWakeupId.make("65b9589e-c6af-4ca3-ad88-46fad9ed5597");
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
      const own = yield* startWakeupRun(lead, wakeupId);
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${own.id}, status = 'running'
      WHERE wakeup_id = ${wakeupId}`;
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make("end-own"),
        threadId: lead,
        runId: own.id,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`late-${kind}`),
        threadId: lead,
        messageId: MessageId.make(
          kind === "steer" ? steerMessageId(wakeupId, 1) : nudgeMessageId(wakeupId),
        ),
        text: "Send the update to Meera.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "system",
        creationSource: "server",
      });
      const followUp = (yield* orchestrator.getThreadProjection(lead)).runs.at(-1)!;
      assert.notStrictEqual(followUp.id, own.id);
      yield* delegation(lead, followUp.id, "from-follow-up");
      yield* delegation(lead, own.id, "from-own");
      yield* delegation(lead, "run-of-no-wakeup", "from-stray");
      assert.strictEqual(yield* turnOf("from-follow-up"), wakeupId);
      assert.strictEqual(yield* turnOf("from-own"), wakeupId);
      assert.deepStrictEqual(yield* companyWork(ThreadId.make("from-stray")), {
        work: "task",
        turn: undefined,
        agent: undefined,
      });
      // A finished wake-up still backs the tasks it asked for.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = ${wakeupId}`;
      assert.strictEqual(yield* turnOf("from-follow-up"), wakeupId);
      assert.strictEqual(yield* turnOf("from-own"), wakeupId);
    }).pipe(Effect.provide(authorityLayer)),
);

it.effect(
  "a plain thread tree is never company work at any depth; one under a lead is, at any depth; links that never reach a root are treated as ended",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-deep" });
      const own = yield* startWakeupRun(lead, "wake-deep");
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${own.id}, status = 'running'
      WHERE wakeup_id = 'wake-deep'`;
      const plain = yield* chain("plain-root", "plain-run", "plain");
      assert.deepStrictEqual(yield* companyWork(plain), { work: "none", turn: undefined });
      const underAvalon = yield* chain(lead, own.id, "avalon-task");
      assert.deepStrictEqual(yield* companyWork(underAvalon), {
        work: "task",
        turn: { orgId, agentId, wakeupId: "wake-deep" },
        agent: undefined,
      });
      // Links that loop never reach a root: the strict answer.
      yield* delegation("loop-b", "loop-run", "loop-a");
      yield* delegation("loop-a", "loop-run", "loop-b");
      assert.deepStrictEqual(yield* companyWork(ThreadId.make("loop-a")), {
        work: "ended",
        turn: undefined,
      });
    }).pipe(Effect.provide(authorityLayer)),
);

// A turn whose content a teammate's turn wrote keeps no shell: the owner's Approve authorises
// the one thing the card showed, not built-ins, and a task it delegates follows it.
it.effect(
  "an approved draft's turn, or one naming an approval it isn't, has no built-in tools; nor have its tasks",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const wakeupId = "wake-approved";
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
      const run = yield* startWakeupRun(lead, wakeupId);
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${run.id}, status = 'running',
        audience = 'owner_only' WHERE wakeup_id = ${wakeupId}`;
      yield* delegation(lead, run.id, "task-of-approval");
      const task = ThreadId.make("task-of-approval");
      // The same agent's ordinary owner-only turn, and its task, keep them as before.
      assert.isUndefined(yield* fullSessionRefusal(lead));
      assert.isUndefined(yield* fullSessionRefusal(task));
      for (const canonical of [true, false]) {
        yield* approvedWakeup({ orgId, agentId, wakeupId, canonical });
        assert.strictEqual(
          yield* fullSessionRefusal(lead),
          SESSION_REFUSAL.approved,
          `${canonical}`,
        );
        assert.strictEqual(
          yield* fullSessionRefusal(task),
          SESSION_REFUSAL.approved,
          `${canonical}`,
        );
      }
      yield* sql`DELETE FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('wake-approved:brief', ${orgId}, ${agentId}, 'routine', 'P2', '{"_tag":"routine"}',
          0, 0, 'claimed', ${wakeupId})`;
      assert.isUndefined(yield* fullSessionRefusal(lead));
    }).pipe(Effect.provide(authorityLayer)),
);

it.effect(
  "an owner-only turn woken by the answer to a question asked for Zoya refuses Bash, including in delegated tasks",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const wakeupId = "wake-answer";
      const askingWakeupId = "wake-asking";
      const raisedWakeupId = "wake-raised";
      const ownerId = `${orgId}:owner`;
      const ownerChatId = `${orgId}:owner-chat`;
      const questionId = "q-answer";
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: askingWakeupId });
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: raisedWakeupId });
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only' WHERE org_id = ${orgId}`;
      const run = yield* startWakeupRun(lead, wakeupId);
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${run.id}, status = 'running'
        WHERE wakeup_id = ${wakeupId}`;
      yield* delegation(lead, run.id, "task-of-answer");
      const task = ThreadId.make("task-of-answer");
      assert.isUndefined(yield* fullSessionRefusal(lead));
      assert.isUndefined(yield* fullSessionRefusal(task));
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', '', 'member'),
          ('meera', ${orgId}, 'meera', 'Meera', '', 'co_owner')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          agent_id, role, joined_at)
        VALUES ('lead-member', ${orgId}, ${ownerChatId}, 'agent', ${agentId}, 'member', '')`;
      for (const [seq, source] of [askingWakeupId, raisedWakeupId].entries()) {
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
            kind, body, mentions_json, status, created_at, source_wakeup_id)
          VALUES (${`message:${source}`}, ${orgId}, ${ownerChatId}, ${seq + 1}, 'agent',
            ${agentId}, ${ownerId}, ${lead}, 'lead-member', 'member', 'text', '', '[]', 'posted', '',
            ${source})`;
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES (${`choice:${source}`}, ${orgId}, ${ownerChatId}, ${`message:${source}`},
            'native', 'choice', 1, '{}', '[]', '')`;
      }
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id,
          chat_id, kind, question, safe, asked_at, due_at, act_at, state, answer, for_chat_id,
          for_person_id, widget_id, raise_widget_id)
        VALUES (${questionId}, ${orgId}, ${agentId}, ${ownerId}, ${ownerChatId}, 'card',
          'Can Tidewater Freight deliver Friday?', 0, 0, 0, 0, 'answered', 'Friday works',
          ${ownerChatId}, 'zoya', ${`choice:${askingWakeupId}`}, ${`choice:${raisedWakeupId}`})`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id, dedupe_key)
        VALUES (${answeredEventId(orgId, questionId)}, ${orgId}, ${agentId}, 'deferral.due', 'P1',
          ${JSON.stringify({
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            subject: { type: "question", questionId, answered: true },
          })}, 0, 0, 'claimed', ${wakeupId}, ${`question-answered:${questionId}`})`;
      assert.isDefined(yield* fullSessionRefusal(lead));
      assert.isDefined(yield* fullSessionRefusal(task));
      yield* sql`UPDATE avalon_questions SET for_person_id = ${ownerId} WHERE question_id = ${questionId}`;
      assert.isUndefined(yield* fullSessionRefusal(lead));
      assert.isUndefined(yield* fullSessionRefusal(task));
      yield* sql`UPDATE avalon_questions SET person_id = 'meera' WHERE question_id = ${questionId}`;
      assert.isDefined(yield* fullSessionRefusal(lead), "an answer from Meera");
      yield* sql`UPDATE avalon_questions SET person_id = ${ownerId} WHERE question_id = ${questionId}`;
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${askingWakeupId}`;
      assert.isDefined(
        yield* fullSessionRefusal(lead),
        "the original card came from a shared turn",
      );
      assert.isDefined(yield* fullSessionRefusal(task));
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only', shared_since = 1
        WHERE wakeup_id = ${askingWakeupId}`;
      assert.isDefined(yield* fullSessionRefusal(lead), "the asking turn was marked shared");
    }).pipe(Effect.provide(authorityLayer)),
);

it.effect("an unknown T3 tool is not visible in an owner-only thread", () =>
  Effect.gen(function* () {
    assert.isFalse(yield* visibleOnAvalonEndpoint("t3_unclassified_tool", lead));
    assert.isTrue(yield* visibleOnAvalonEndpoint("space_find", lead));
    assert.isTrue(yield* visibleOnAvalonEndpoint("delegate_task", lead));
  }),
);

it("counts every upstream toolkit's tools as T3's, so a new one is hidden until Avalon lists it", async () => {
  const folder = NodePath.resolve(import.meta.dirname, "../../mcp/toolkits");
  const names: Array<string> = [];
  for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const exported: Record<string, unknown> = await import(
      NodePath.join(folder, entry.name, "tools.ts")
    );
    for (const value of Object.values(exported))
      if (
        (typeof value === "object" || typeof value === "function") &&
        value !== null &&
        "tools" in value
      )
        names.push(...Object.keys(value.tools as object));
  }
  assert.isAbove(names.length, 50);
  assert.deepStrictEqual(
    names.filter((name) => !isT3Tool(name)),
    [],
  );
});

it.effect(
  "a web-only stamp matches only exact web stamps, rejects look-alike keys, and keeps non-web reads past the cap",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const turn = { orgId, wakeupId: "wake-web-only" };
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: turn.wakeupId });
      const webOnly = Effect.map(
        outsideStamp(turn),
        (source) => source !== undefined && isWebOnlyStamp(source),
      );
      assert.isFalse(yield* webOnly);

      yield* markOutside(turn, "web search");
      assert.isTrue(yield* webOnly);
      yield* markOutside(turn, "web:example.com");
      assert.isTrue(yield* webOnly);

      // Even after 9 distinct web hosts (past READS_MAX = 8), adding a mail read drops web-only.
      for (let i = 1; i <= 9; i += 1) yield* markOutside(turn, `web:host-${i}.example`);
      assert.isTrue(yield* webOnly);
      yield* markOutside(turn, "conn-mail", [{ k: "mail", from: "a@vendor.example" }]);
      assert.isFalse(yield* webOnly);

      // Look-alike / malformed / non-web keys never pass as web-only.
      for (const bad of [
        "conn_mail",
        "web",
        "web-mail",
        "websearch",
        "web search extra",
        "web:",
        "web:evil/path",
        "web:bad host",
        "web:..",
        "web:example.com\tnot-json",
        'web:example.com\t{"r":[]}',
        'web:example.com\t{"r":[{"k":"unknown"}]}',
        'web:example.com\t{"r":[{"k":"web","id":"conn-1"}]}',
        'web:example.com\t{"r":[{"k":"web","own":"p-1"}]}',
        "files-read",
        "bills",
        "social:@studio",
        "github",
      ]) {
        assert.isFalse(isWebOnlyStamp(bad), bad);
        yield* sql`INSERT OR REPLACE INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
          VALUES (${orgId}, ${turn.wakeupId}, 0, ${bad})`;
        assert.isFalse(yield* webOnly, bad);
      }
      for (const good of [
        "web search",
        "web:example.com",
        "web:[::1]",
        'web search\t{"r":[{"k":"web"}]}',
        'web:example.com\t{"r":[{"k":"web","host":"example.com"},{"k":"web"}]}',
      ]) {
        assert.isTrue(isWebOnlyStamp(good), good);
      }
    }).pipe(Effect.provide(authorityLayer)),
);

it.effect(
  "a check-in carrying a reserved left relay from someone else refuses full-session tools without marking outside",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const wakeupId = AvalonWakeupId.make("check-in-left-relay");
      const ownerId = `${orgId}:owner`;
      const ownerChatId = `${orgId}:owner-chat`;
      const eventId = "ev-checkin-left";
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only' WHERE wakeup_id = ${wakeupId}`;
      yield* sql`INSERT OR IGNORE INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', '')`;
      const run = yield* startWakeupRun(lead, wakeupId);
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${run.id}, status = 'running'
        WHERE wakeup_id = ${wakeupId}`;
      const task = yield* chain(lead, run.id, "left-relay-child");
      assert.isUndefined(yield* fullSessionRefusal(lead));
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'pulse', 'P1',
          ${JSON.stringify({ _tag: "pulse", provenance: { _tag: "system" }, factKeys: [] })},
          0, 0, 'claimed', ${wakeupId})`;
      const mateRelay = JSON.stringify({
        kind: "sent_by",
        agentId,
        personId: "zoya",
        personName: "Zoya",
      });
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, agent_id, held_at, deliver_at, relay_json)
        VALUES ('hold-mate', ${orgId}, ${ownerChatId}, ${ownerId}, 'relay:w1:checkin-1',
          'Invented: Zoya asked to redeploy.', 'chat', ${agentId}, 0, 1000, ${mateRelay})`;
      yield* reserveLeft({ orgId, personId: ownerId, eventId, holdIds: ["hold-mate"], at: 0 });

      const leadRefusal = yield* fullSessionRefusal(lead);
      assert.isDefined(leadRefusal);
      assert.notStrictEqual(leadRefusal, SESSION_REFUSAL.outside);
      assert.strictEqual(yield* fullSessionRefusal(task), leadRefusal);
      assert.isFalse(yield* outsideRead({ orgId, wakeupId }));

      // A multi-asker relay with no personId also refuses full-session tools.
      const multiRelay = JSON.stringify({
        kind: "sent_by",
        agentId,
        personName: "Zoya and Meera",
      });
      yield* sql`UPDATE avalon_held_posts SET relay_json = ${multiRelay} WHERE hold_id = 'hold-mate'`;
      assert.strictEqual(yield* fullSessionRefusal(lead), leadRefusal);

      // The owner's own relay or a non-relay clean note keeps full-session tools.
      const ownerRelay = JSON.stringify({
        kind: "sent_by",
        agentId,
        personId: ownerId,
        personName: "Owner",
      });
      yield* sql`UPDATE avalon_held_posts SET relay_json = ${ownerRelay} WHERE hold_id = 'hold-mate'`;
      assert.isUndefined(yield* fullSessionRefusal(lead));
      assert.isUndefined(yield* fullSessionRefusal(task));
      yield* sql`UPDATE avalon_held_posts SET relay_json = NULL WHERE hold_id = 'hold-mate'`;
      assert.isUndefined(yield* fullSessionRefusal(lead));
    }).pipe(
      Effect.provide(
        authorityLayerWithDatabase(
          AvalonPersistence.layer.pipe(
            Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
          ),
        ),
      ),
    ),
);
