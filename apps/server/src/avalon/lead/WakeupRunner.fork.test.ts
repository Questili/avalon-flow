import { assert, describe, it } from "@effect/vitest";
import { AvalonChatId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Budget from "./AvalonBudget.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import { markOutside, outsideRead, outsideStamp } from "./OutsideContent.ts";
import { onPersonJoined } from "./ChatSharing.ts";
import { recordJoin } from "../chat/sharing.ts";
import * as TaskWake from "./TaskWake.ts";
import { sensitiveShown, turnSensitive } from "../work/sensitiveReads.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { AvalonSessionContext } from "./turn/sessionContext.ts";
import * as SessionCompaction from "../host/sessionCompaction.ts";
import { WARM_SESSION_MS, AvalonBoot } from "./sessionCarry.ts";
import { CARRIED_TURN_NOTE } from "./LeadPrompt.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import {
  ownerSays,
  run,
  seedCarry,
  wake,
  orgId,
  agentId,
  event,
  selection,
} from "./WakeupRunner.testkit.ts";
import {
  provideDeterministicTestRuntime,
  blockedBackgroundSelection,
  taskNotice,
  sessions,
  readCarryHook,
  presentFixtureSession,
  carryHarness,
  OLD_RULE,
  seedCarryRoom,
  carryRows,
  carryProjection,
  carriedSend,
  forkPrefix,
  forkEvent,
  outsideFixture,
} from "./WakeupRunner.suite.testkit.ts";

describe("WakeupRunner (fork)", () => {
  it.effect.each([
    "worked",
    "owner group",
    "owner group agent added",
    "owner group digest changed",
    "other chat",
    "failed",
    "chat only",
    "past the size limit",
    "in use under the limit",
    "confined room",
    "marked under the old rule",
    "standing changed while idle",
    "org paused",
    "agent paused",
    "at limit",
    "off",
    "running",
    "too cold",
    "provider without a warm cache",
  ] as const)("compaction keeps a single warm receipt and respects %s", (scenario) => {
    const oldRule = "Use the old Tidewater code.";
    const newRule = "Use the new Juniper code.";
    let rules = oldRule;
    let standingPart = "Owner permission is active.";
    return Effect.gen(function* () {
      const room = scenario === "confined room";
      const group = scenario.startsWith("owner group");
      const summarized =
        scenario === "worked" ||
        scenario === "chat only" ||
        scenario === "past the size limit" ||
        scenario === "owner group" ||
        scenario === "owner group agent added";
      const sql = room ? yield* seedCarryRoom : yield* seedCarry;
      if (group)
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('room', ${orgId}, 'team_group', 'Tidewater dispatch', 0, '2026-11-26')`;
      const chat = room || group ? "room" : "direct";
      yield* wake("tidewater-first", chat);
      yield* wake("tidewater-work", chat);
      const [first, last] = yield* carryRows;
      const fingerprint = "fixed-part";
      yield* sql`INSERT INTO avalon_cache_parts VALUES (${fingerprint}, ${orgId}, ${room ? "confined" : "owner"}, ${agentId},
        ${selection.model}, ${last!.lastRequestAt}, ${last!.lastRequestAt})`;
      yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
      yield* sql`UPDATE avalon_wakeups SET cache_part = ${fingerprint},
        context_tokens = ${scenario === "past the size limit" ? 160_000 : 46_000}
        WHERE wakeup_id = ${last!.wakeupId}`;
      if (scenario === "standing changed while idle") standingPart = "Owner permission is gone.";
      if (scenario === "marked under the old rule")
        yield* markOutside({ orgId, wakeupId: first!.wakeupId }, "file");
      if (summarized) yield* sensitiveShown({ orgId, wakeupId: first!.wakeupId });
      if (scenario === "org paused")
        yield* sql`INSERT INTO avalon_org_state (org_id,paused,paused_at,paused_by)
          VALUES (${orgId},1,1,'owner')`;
      if (scenario === "agent paused")
        yield* sql`UPDATE avalon_agents SET paused_at = '2026-11-29T00:00:00Z' WHERE org_id = ${orgId}`;
      if (scenario === "at limit") {
        yield* (yield* Budget.AvalonBudget).set(
          [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
          { orgId, limits: { leadUnits: 100, workerUnits: null } },
        );
        yield* sql`UPDATE avalon_budget SET lead_units = 150 WHERE org_id = ${orgId}`;
      }
      if (scenario === "running")
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id,org_id,agent_id,model,started_at,status,event_ids)
          VALUES ('other-turn',${orgId},${agentId},${selection.model},9999999,'running','[]')`;
      if (scenario === "provider without a warm cache")
        yield* sql`UPDATE avalon_leads SET models_json = ${JSON.stringify(blockedBackgroundSelection)}
          WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* TestClock.adjust(
        scenario === "too cold"
          ? "56 minutes"
          : scenario === "past the size limit" || scenario === "in use under the limit"
            ? "2 minutes"
            : "52 minutes",
      );
      let requests = 0;
      const runCompaction = SessionCompaction.check({
        now: Clock.currentTimeMillis,
        settings: (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
          Effect.map((s) => ({ ...s, avalonSessionUpkeep: scenario !== "off" })),
        ),
        roster: () => "a".repeat(64),
        request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
          assert.isTrue(yield* stillDue);
          requests++;
          return {
            status: scenario === "failed" ? ("failed" as const) : ("completed" as const),
            summary: "Dispatch has an open rate question for 16:00.",
            usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
          };
        }),
      });
      // The audience digest counts people only, so an added agent keeps the warm session.
      if (scenario === "owner group agent added")
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('room-lead', ${orgId}, 'room', 'agent', ${agentId}, 'member', '2026-11-26')`;
      // A moved history floor changes the digest without widening the human audience.
      if (scenario === "owner group digest changed")
        yield* sql`UPDATE avalon_chat_members SET joined_seq = 1
          WHERE org_id = ${orgId} AND chat_id = 'room' AND principal_kind = 'person'`;
      yield* runCompaction;
      yield* runCompaction;
      const ledger = yield* sql`SELECT kind, thread_id, run_id, event_ids FROM avalon_wakeups
        WHERE json_extract(carry_json, '$.action') = 'compaction'`;
      if (!summarized && scenario !== "other chat" && scenario !== "failed") {
        assert.strictEqual(requests, 0);
        assert.deepStrictEqual(ledger, []);
        return;
      }
      assert.strictEqual(requests, 1);
      assert.deepStrictEqual(ledger, [
        { kind: "upkeep", thread_id: null, run_id: null, event_ids: "[]" },
      ]);
      assert.lengthOf(
        yield* sql`SELECT * FROM avalon_budget_charges WHERE wakeup_id LIKE ${`${STORED_ID.compaction}%`}`,
        1,
      );
      if (scenario === "failed") {
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_wakeups WHERE json_extract(carry_json, '$.action') = 'compaction'`,
          [{ status: "failed" }],
        );
        yield* TestClock.adjust("8 minutes");
        yield* wake("tidewater-after-failed-maintenance");
        assert.include((yield* carryRows).at(-1), { reason: "cold_large", sent: "fresh" });
        assert.notInclude(carriedSend(yield* carryProjection).text, "open rate question");
        return;
      }
      if (scenario === "other chat") {
        yield* wake("wrong-chat", "other-direct");
        assert.notInclude(carriedSend(yield* carryProjection).text, "open rate question");
        assert.notEqual((yield* carryRows).at(-1)?.reason, "summary");
        return;
      }
      rules = newRule;
      // Past the limit, and with a briefing changed since, the next turn still gets the summary.
      if (scenario === "past the size limit") standingPart = "Owner permission is gone.";
      yield* wake("tidewater-restarted", chat);
      const next = (yield* carryRows).findLast((one) => one.reason === "summary");
      assert.isDefined(next, JSON.stringify(yield* carryRows));
      const sent = carriedSend(yield* carryProjection);
      assert.isTrue(sent.run.freshContext);
      assert.match(
        sent.text!,
        /# Standing rules\n\nUse the new Juniper code\.[\s\S]*# This chat so far[\s\S]*open rate question/,
      );
      assert.notInclude(sent.text!, oldRule);
      assert.notInclude(sent.text!, "# Standing rules changed since your previous turn");
      // The summary holds what the old session was shown, so it keeps that session's marks.
      assert.isTrue(yield* turnSensitive(orgId, next!.wakeupId));
    }).pipe(
      Effect.provide(
        carryHarness({
          ...(scenario === "provider without a warm cache"
            ? { settings: { avalonNonClaudeAgents: true } }
            : scenario === "marked under the old rule"
              ? { settings: OLD_RULE }
              : {}),
          includeRulebook: true,
          standingRules: () => rules,
          standingParts: () => [standingPart],
          toolOutputs:
            scenario === "chat only"
              ? []
              : [{ tool: "memory_search", output: "Invented record key W-6" }],
          beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    [
      "owner permission withdrawn",
      "Standing permissions from the owner: pay invoices under 500 USD.",
      "Standing permissions from the owner: none.",
    ],
    ["co-owner demoted", '"Meera": co-owner', '"Meera": member'],
    ["older snapshot", "Owner permissions unchanged.", "Owner permissions unchanged."],
  ] as const)(
    "a changed standing part starts fresh across a restart: %s",
    ([name, before, after]) => {
      let part: string = before;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        if (name === "older snapshot")
          yield* sql`UPDATE avalon_session_seen SET snapshot_json = json_remove(snapshot_json, '$.standing')`;
        part = after;
        yield* wake("tidewater-after-restart").pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provideMerge(
                Layer.merge(
                  Layer.fresh(AvalonSessionContext.layer).pipe(
                    Layer.provide(presentFixtureSession),
                  ),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
        assert.include((yield* carryRows).at(-1), {
          sent: "fresh",
          reason: name === "older snapshot" ? "unseen" : "standing",
        });
        assert.deepStrictEqual(yield* sessions(), [1, 2]);
      }).pipe(
        Effect.provide(carryHarness({ standingParts: () => [part] })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    "same readers",
    "sensitive",
    "joined",
    "left",
    "demoted",
    "promoted",
    "widened",
    "narrowed",
    "restart",
    "off",
  ] as const)("confined room continuation: %s", (scenario) =>
    Effect.gen(function* () {
      const sql = yield* seedCarryRoom;
      yield* wake("tidewater-first", "room");
      if (scenario === "sensitive") {
        const [first] = yield* carryRows;
        yield* sensitiveShown({ orgId, wakeupId: first!.wakeupId });
      }
      switch (scenario) {
        case "joined":
          yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
              VALUES (${orgId}, 'arjun', 'arjun', 'Arjun', 'member', '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
              VALUES ('room-arjun', ${orgId}, 'room', 'person', 'arjun', 'member', '2026-11-27')`;
          break;
        case "left":
          yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-27' WHERE member_id = 'room-meera'`;
          break;
        case "demoted":
          yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'meera'`;
          break;
        case "promoted":
          yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'zoya'`;
          break;
        case "widened":
          yield* sql`UPDATE avalon_chats SET shared_from_seq = 0 WHERE chat_id = 'room'`;
          break;
        case "narrowed":
          yield* sql`UPDATE avalon_chats SET shared_from_seq = 2 WHERE chat_id = 'room'`;
          break;
        case "restart":
          yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'zoya'`;
          break;
      }
      const next = wake("tidewater-second", "room");
      if (scenario === "restart")
        yield* next.pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provideMerge(
                Layer.merge(
                  Layer.fresh(AvalonSessionContext.layer).pipe(
                    Layer.provide(presentFixtureSession),
                  ),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
      else yield* next;
      const [, second] = yield* carryRows;
      if (scenario === "same readers" || scenario === "sensitive")
        assert.include(second, { reason: null, sent: "carried" });
      else if (scenario === "off") assert.include(second, { sent: "fresh" });
      else assert.include(second, { reason: "members", sent: "fresh" });
      if (scenario === "sensitive") assert.isTrue(yield* turnSensitive(orgId, second!.wakeupId));
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: scenario !== "off" } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    ["mcp__avalon__list_tasks", "fresh", "standing"],
    ["ToolSearch", "carried", null],
  ] as const)("a confined room after a %s call", ([tool, sent, reason]) =>
    Effect.gen(function* () {
      yield* seedCarryRoom;
      yield* wake("tidewater-first", "room");
      yield* wake("tidewater-second", "room");
      assert.include((yield* carryRows).at(-1), { sent, reason });
    }).pipe(
      Effect.provide(carryHarness({ toolOutputs: [{ tool, output: "Invented task W-6" }] })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    "interleave",
    "join",
    "member join",
    "outside",
    "outside join",
    "mixed",
    "steer",
    "restart",
    "legacy",
    "fallback",
  ] as const)("isolates owner chat sessions: %s", (scenario) =>
    Effect.gen(function* () {
      const hold = yield* Deferred.make<void>();
      let current: AvalonSessionContext["Service"] | undefined;
      let block = false;
      const steers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
      yield* Effect.gen(function* () {
        current = yield* AvalonSessionContext;
        const sql = yield* seedCarry;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, team_id)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26', NULL),
                   ('team', ${orgId}, 'team_group', 'Team', 0, '2026-11-26', NULL)`;
        const latest = carryRows.pipe(Effect.map((rows) => rows.at(-1)!));
        if (scenario === "legacy") {
          yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
            commandId: CommandId.make("legacy-thread"),
            threadId: ThreadId.make(`${STORED_ID.prefix}legacy`),
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            title: "Legacy lead",
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            createdBy: "system",
            creationSource: "server",
          });
          yield* sql`INSERT INTO avalon_agent_threads (org_id, agent_id, thread_id, started_at)
              VALUES (${orgId}, ${agentId}, ${`${STORED_ID.prefix}legacy`}, '2026-11-26')`;
        }
        yield* wake("dispatch-1");
        const direct = yield* latest;
        yield* wake("dispatch-2", "private");
        const group = yield* latest;
        const groupRequest =
          scenario === "member join" ? carriedSend(yield* carryProjection) : undefined;
        if (scenario === "legacy") {
          assert.notEqual(direct.threadId, `${STORED_ID.prefix}legacy`);
          assert.notEqual(group.threadId, `${STORED_ID.prefix}legacy`);
          return;
        }
        if (scenario === "outside" || scenario === "outside join")
          yield* markOutside({ orgId, wakeupId: group.wakeupId }, "file");
        if (scenario === "mixed") {
          const mixed = yield* ownerSays("dispatch-mixed", "private");
          if (mixed._tag !== "chat.message") throw new Error("Expected a chat event");
          yield* queue.enqueue({
            ...mixed,
            origin: { agentId, chatId: AvalonChatId.make("direct") },
          });
          yield* Fiber.join(yield* run());
          const row = yield* latest;
          assert.include(row, { sent: "fresh", reason: "other_chat" });
          assert.notEqual(row.threadId, group.threadId);
          assert.notEqual(row.threadId, direct.threadId);
        }
        if (scenario === "steer") {
          assert.notEqual(direct.threadId, group.threadId);
          block = true;
          yield* queue.enqueue(yield* ownerSays("dispatch-live", "direct"));
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const fiber = yield* run();
          yield* Fiber.join(running);
          yield* queue.enqueue(yield* ownerSays("dispatch-foreign", "private"));
          yield* queue.enqueue(yield* ownerSays("dispatch-local", "direct"));
          const steer = yield* Queue.take(steers);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
          block = false;
          const answered = yield* latest;
          assert.include(
            answered,
            { sent: "carried", reason: null, threadId: direct.threadId },
            JSON.stringify(answered),
          );
          const events = yield* sql<{ event_id: string }>`SELECT event_id FROM avalon_events
              WHERE wakeup_id = ${(yield* latest).wakeupId} ORDER BY event_id`;
          assert.deepStrictEqual(
            events.map((row) => row.event_id),
            ["dispatch-live", "dispatch-local"],
          );
          assert.include(steer.messageId, STORED_ID.steerMsg);
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { sent: "carried", threadId: group.threadId });
          return;
        }
        if (scenario === "fallback") {
          yield* queue.enqueue(event("dispatch-routine"));
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
          yield* queue.enqueue({
            ...event("dispatch-crossed"),
            _tag: "pulse",
            factKeys: [],
            origin: { agentId, chatId: AvalonChatId.make("private") },
          });
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { reason: "other_chat", sent: "fresh" });
        }
        if (scenario === "restart") yield* wake("dispatch-team-before-restart", "team");
        const joins =
          scenario === "join" || scenario === "member join" || scenario === "outside join";
        if (joins) {
          const chatId = AvalonChatId.make("private");
          const personId = AvalonPersonId.make(scenario === "join" ? "meera" : "zoya");
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
                VALUES ('private-new-reader', ${orgId}, ${chatId}, 'person', ${personId}, 'member', '2026-11-26')`;
              yield* recordJoin(sql, { orgId, chatId, memberId: "private-new-reader" });
              yield* onPersonJoined({ orgId, chatId, personId });
            }),
          );
        }
        const team = scenario === "restart" ? yield* latest : undefined;
        const repeat = Effect.gen(function* () {
          current = yield* AvalonSessionContext;
          yield* wake("dispatch-3");
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
          if (scenario === "interleave" || scenario === "restart") {
            yield* wake("dispatch-team", "team");
            if (team !== undefined)
              assert.include(yield* latest, { sent: "carried", threadId: team.threadId });
          }
          yield* wake("dispatch-4", "private");
          const next = yield* latest;
          if (joins) {
            // What the session read, outside text included, stays with its old readers.
            assert.include(next, { sent: "fresh", reason: "members" });
            assert.notEqual(next.threadId, group.threadId);
            if (scenario === "member join") {
              const [audience] =
                yield* sql`SELECT audience FROM avalon_wakeups WHERE wakeup_id = ${next.wakeupId}`;
              assert.deepStrictEqual(audience, { audience: "shared" });
              const [old] = yield* sql<{
                ended_at: string | null;
              }>`SELECT ended_at FROM avalon_agent_threads WHERE thread_id = ${group.threadId}`;
              assert.isString(old?.ended_at);
              const request = carriedSend(yield* carryProjection);
              assert.include(groupRequest!.text, "Invented owner-only dispatch rule.");
              assert.notInclude(request.text, "Invented owner-only dispatch rule.");
              assert.notInclude(request.text, CARRIED_TURN_NOTE);
              assert.notEqual(request.run.providerThreadId, groupRequest!.run.providerThreadId);
              return;
            }
            yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-29' WHERE member_id = 'private-new-reader'`;
            yield* wake("dispatch-after-leave", "private");
            assert.notEqual((yield* latest).threadId, group.threadId);
            return;
          }
          // An earlier outside read keeps the chat's own session; its next turn starts clean.
          assert.include(next, { threadId: group.threadId, sent: "carried", reason: null });
          if (scenario === "outside")
            assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
          yield* wake("dispatch-5");
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
        });
        if (scenario === "join" || scenario === "restart")
          yield* repeat.pipe(
            Effect.provide(
              Layer.fresh(WakeupRunner.layer).pipe(
                Layer.provideMerge(
                  Layer.merge(
                    Layer.fresh(AvalonSessionContext.layer).pipe(
                      Layer.provide(presentFixtureSession),
                    ),
                    Layer.succeed(AvalonBoot, "owner-chat-restart"),
                  ),
                ),
              ),
            ),
          );
        else yield* repeat;
        assert.notEqual(direct.threadId, group.threadId);
        if (scenario === "interleave") {
          const saved = yield* sql<{
            chat_id: string;
            native_session_id: string;
            audience: string | null;
          }>`
              SELECT chat_id, native_session_id, json_extract(snapshot_json, '$.audience') AS audience FROM avalon_session_seen ORDER BY chat_id`;
          assert.deepStrictEqual(
            saved.map(({ chat_id }) => chat_id),
            ["direct", "private", "team"],
          );
          assert.lengthOf(new Set(saved.map(({ native_session_id }) => native_session_id)), 3);
          assert.isString(saved[1]?.audience);
          assert.isString(saved[2]?.audience);
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            ...(scenario === "member join"
              ? { includeRulebook: true, standingRules: () => "Invented owner-only dispatch rule." }
              : {}),
            beforeTurn: ({ threadId }) => readCarryHook(threadId, current).pipe(Effect.asVoid),
            providerSteers: steers,
            holdRunning: () => (block ? hold : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a task from an ended owner group reports direct without adopting the old run", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("dispatch-direct");
        const direct = (yield* carryRows).at(-1)!;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        yield* wake("dispatch-group", "private");
        const asked = yield* carryProjection;
        const task = yield* taskNotice(asked.thread.id, asked.runs[0]!, "dispatch");
        yield* sql`UPDATE avalon_agent_threads SET ended_at = '2026-11-29' WHERE thread_id = ${asked.thread.id}`;
        const lane = yield* TaskWake.taskChat(asked.thread.id);
        assert.strictEqual(lane?.chatId, "direct");
        const { run: notice, message } = yield* task.dispatch;
        const tasks = yield* TaskWake.make;
        yield* tasks.scan;
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_events WHERE tag = 'task.finished'`, 1);
        yield* tasks.enqueue(message);
        yield* Fiber.join(yield* run());
        yield* Deferred.succeed(held, undefined);
        const last = (yield* carryRows).at(-1)!;
        assert.include(last, { sent: "fresh", reason: "other_chat" });
        assert.notEqual(last.threadId, asked.thread.id);
        assert.notEqual(last.threadId, direct.threadId);
        const [answer] = yield* sql`SELECT w.run_id, json_extract(e.json, '$.chatId') AS chat
          FROM avalon_wakeups w JOIN avalon_events e USING (org_id, wakeup_id)
          WHERE w.wakeup_id = ${last.wakeupId}`;
        assert.strictEqual(answer?.["chat"], "direct");
        assert.isString(answer?.["run_id"]);
        assert.notEqual(answer?.["run_id"], notice.id);
      }).pipe(
        Effect.provide(
          carryHarness({
            holdRunning: (ordinal) => (ordinal === 2 ? held : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "one-off work is stored for minutes, a person's chat for an hour until its own gaps say otherwise",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        // Past the size a cold session may go on at, so the next talk starts a new one.
        const longTalk = sql`UPDATE avalon_wakeups SET context_tokens = 46000,
          cache_measurement = '{"read":30000,"written":3000}'`;
        const last = Effect.map(carryRows, (rows) => rows.at(-1)!);
        yield* wake("hello");
        assert.include(yield* last, { sent: "fresh", store: "hour" });
        yield* longTalk;
        yield* TestClock.adjust("3 hours");
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("owner-check"));
        yield* Fiber.join(yield* run());
        assert.include(yield* last, { sent: "fresh", store: "short" });
        // The session goes on as it always did, on the store it began with.
        yield* TestClock.adjust("20 minutes");
        yield* wake("joins-it");
        assert.include(yield* last, { sent: "carried", store: "short" });
        for (const [id, store] of [
          ["second", "hour"],
          ["third", "hour"],
          ["nobody-came-back", "short"],
        ] as const) {
          yield* longTalk;
          yield* TestClock.adjust("3 hours");
          yield* wake(id);
          assert.include(yield* last, { sent: "fresh", store }, id);
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
          }),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect(
    "an outside-marked owner wake forks the clean session and leaves it carried for the next chat turn",
    () => {
      const fixture = outsideFixture();
      const notes = new Map<ThreadId, string>();
      const sources = new Map<ThreadId, string | undefined>();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const cleanKey = { orgId, agentId, threadId: clean!.threadId };
        const cleanSeen = yield* sessions.previous(cleanKey);
        assert.isDefined(cleanSeen);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        const fork = (yield* carryRows).at(-1)!;
        assert.isTrue(fork.threadId.startsWith(forkPrefix));
        assert.include(fork, { sent: "fork", carriedFrom: clean!.threadId, outsideAtBuild: 1 });
        // A copy that asked for less than its parent's text already says would be refused.
        assert.deepStrictEqual([clean!.store, fork.store], ["hour", "hour"]);
        assert.strictEqual(sources.get(fork.threadId), cleanSeen?.nativeSessionId);
        assert.deepEqual(yield* sessions.previous(cleanKey), cleanSeen);
        assert.isTrue(yield* outsideRead({ orgId, wakeupId: fork.wakeupId }));
        const own = yield* carryProjection;
        assert.include(carriedSend(own).text, "SENTINEL-JUNIPER-7731");
        assert.isTrue(
          own.turnItems.some(
            (item) => item.type === "dynamic_tool" && item.output === "SENTINEL-JUNIPER-7731",
          ),
        );
        const posted = "I summarized the dispatch change.";
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, change_seq, author_kind,
        author_agent_id, author_thread_id, author_owner_person_id, author_member_id, source_wakeup_id,
        author_role, kind, body, mentions_json, status, created_at)
        SELECT 'fork-post', ${orgId}, 'direct', MAX(seq) + 1, MAX(change_seq) + 1, 'agent',
          ${agentId}, ${fork.threadId}, 'owner', 'direct-lead', ${fork.wakeupId},
          'member', 'text', ${posted}, '[]', 'posted', '2026-11-26'
        FROM avalon_messages WHERE chat_id = 'direct'`;
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages WHERE chat_id = 'direct')
        WHERE chat_id = 'direct'`;
        assert.deepEqual(yield* sql`SELECT thread_id FROM avalon_leads`, [
          { thread_id: clean!.threadId },
        ]);
        yield* queue.enqueue(forkEvent("outside-two"));
        yield* Fiber.join(yield* run());
        const nextFork = (yield* carryRows).at(-1)!;
        assert.include(
          nextFork,
          { sent: "fork", carriedFrom: clean!.threadId },
          JSON.stringify(nextFork),
        );
        assert.notEqual(nextFork.threadId, fork.threadId);
        assert.deepStrictEqual(yield* sql`SELECT thread_id FROM avalon_session_seen`, [
          { thread_id: clean!.threadId },
        ]);
        const ended = yield* sql<{
          ended: number;
        }>`SELECT ended_at IS NOT NULL AS ended FROM avalon_agent_threads
        WHERE thread_id IN (${fork.threadId}, ${nextFork.threadId})`;
        assert.deepStrictEqual(ended, [{ ended: 1 }, { ended: 1 }]);
        yield* wake("clean-next");
        const next = (yield* carryRows).at(-1)!;
        assert.include(next, { sent: "carried", threadId: clean!.threadId });
        assert.include(notes.get(clean!.threadId), posted);
        assert.notInclude(notes.get(clean!.threadId), "SENTINEL-JUNIPER-7731");
        assert.notInclude(carriedSend(yield* carryProjection).text, "SENTINEL-JUNIPER-7731");
        assert.notInclude(
          JSON.stringify(yield* sessions.previous(cleanKey)),
          "SENTINEL-JUNIPER-7731",
        );
        assert.isUndefined(sessions.forThread(clean!.threadId)?.delta);
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            recentChat: true,
            turnText: (input) => input.events.find((entry) => entry._tag === "github")?.summary,
            toolOutputs: (id) =>
              id.startsWith(forkPrefix)
                ? [{ tool: "avalon_github_diff", output: "SENTINEL-JUNIPER-7731" }]
                : [],
            beforeTurn: ({ threadId }) =>
              Effect.gen(function* () {
                sources.set(threadId, sessions.disposable(threadId)?.source);
                notes.set(threadId, yield* readCarryHook(threadId, sessions));
              }),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["cold large", "cold_large", 10_000],
    ["already marked (old rule)", "marked", 10_000],
    ["outside-read", null, 10_000],
    ["membership changed", "members", 10_000],
    ["right at the fork bound", null, 120_000],
  ] as const)(
    "an outside wake against a %s clean session uses the right disposable mode",
    ([scenario, reason, tokens]) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens}, cache_measurement = '{"read":500,"written":0}'
        WHERE wakeup_id = ${clean!.wakeupId}`;
        if (scenario === "cold large") yield* TestClock.adjust(WARM_SESSION_MS + 1);
        const read = scenario === "already marked (old rule)" || scenario === "outside-read";
        if (read)
          yield* markOutside({ orgId, wakeupId: clean!.wakeupId }, "web:invented-host.example");
        if (scenario === "membership changed")
          yield* sql`UPDATE avalon_chat_members SET joined_at = '2026-11-30'
          WHERE chat_id = 'direct' AND member_id = 'direct-owner'`;
        const existing = yield* sql`SELECT * FROM avalon_session_seen`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const last = (yield* carryRows).at(-1)!;
        assert.isTrue(last.threadId.startsWith(forkPrefix));
        assert.include(last, {
          sent: reason === null ? "fork" : "fresh",
          reason,
          throwaway: reason === null ? null : 1,
        });
        assert.deepEqual(yield* sql`SELECT * FROM avalon_session_seen`, existing);
        assert.strictEqual(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }), read);
        // A copy takes its own read only, never the parent's.
        if (scenario === "outside-read") {
          const stamp = yield* outsideStamp({ orgId, wakeupId: last.wakeupId });
          assert.include(stamp, "github");
          assert.notInclude(stamp, "invented-host.example");
        }
        assert.strictEqual(
          carriedSend(yield* carryProjection).text,
          reason === null ? "Tidewater message" : "Wake up",
        );
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: scenario === "already marked (old rule)" ? OLD_RULE : {},
            beforeTurn: ({ threadId }) =>
              Effect.gen(function* () {
                // The dedicated isolation case exercises the SDK hook with the runner's context.
                if (!threadId.startsWith(forkPrefix)) yield* readCarryHook(threadId);
              }),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["over the fork bound", 120_001],
    ["without a native id", 10_000],
  ] as const)(
    "an outside wake whose fork would cost more than carrying takes today's road: %s",
    ([scenario, tokens]) => {
      const fixture = outsideFixture();
      const road = Effect.fn("test.road")(function* (fork: boolean) {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens}, cache_measurement = '{"read":500,"written":0}'
          WHERE wakeup_id = ${clean!.wakeupId}`;
        if (scenario === "without a native id")
          yield* sql`UPDATE avalon_session_seen SET native_session_id = ''`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const outside = (yield* carryRows).at(-1)!;
        const sent = carriedSend(yield* carryProjection);
        yield* wake("clean-next");
        const next = (yield* carryRows).at(-1)!;
        return {
          fork,
          outside: {
            onClean: outside.threadId === clean!.threadId,
            sent: outside.sent,
            reason: outside.reason,
            throwaway: outside.throwaway,
            text: sent.text,
            fresh: sent.run.freshContext,
          },
          next: {
            onClean: next.threadId === clean!.threadId,
            sent: next.sent,
            reason: next.reason,
          },
        };
      });
      const withFork = (fork: boolean) =>
        road(fork).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, ...OLD_RULE },
              beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      return Effect.gen(function* () {
        const today = yield* withFork(false);
        const forked = yield* withFork(true);
        // The same wake costs exactly what it costs today: the same session, send and reset.
        assert.deepStrictEqual({ ...forked, fork: false }, today);
        assert.include(today.outside, { onClean: true, sent: "carried", throwaway: null });
        assert.include(today.next, { onClean: true, sent: "fresh", reason: "marked" });
      });
    },
  );

  it.effect("a fresh wake that refuses a marked parent takes none of its outside stamps", () => {
    const fixture = outsideFixture();
    const road = (fork: boolean) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* markOutside({ orgId, wakeupId: clean!.wakeupId }, "web:invented-host.example");
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const outside = (yield* carryRows).at(-1)!;
        return {
          fork: outside.threadId.startsWith(forkPrefix),
          sent: outside.sent,
          reason: outside.reason,
          stamp: yield* outsideStamp({ orgId, wakeupId: outside.wakeupId }),
        };
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: fork, ...OLD_RULE },
          }),
        ),
        provideDeterministicTestRuntime,
      );
    return Effect.gen(function* () {
      const today = yield* road(false);
      const forked = yield* road(true);
      assert.include(forked, { fork: true, sent: "fresh", reason: "marked" });
      // Its own outside read stays; the refused parent's source does not ride along.
      assert.strictEqual(forked.stamp, today.stamp);
      assert.notInclude(forked.stamp, "invented-host.example");
    });
  });

  it.effect("two outside wakes after a saved summary send it no more often than today", () => {
    const fixture = outsideFixture();
    const road = (fork: boolean) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean-with-summary");
        yield* sql`UPDATE avalon_session_seen SET summary = 'Invented safe same-chat summary', summary_at = 1`;
        const sends = [];
        for (const id of ["outside-one", "outside-two"]) {
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent(id));
          yield* Fiber.join(yield* run());
          const row = (yield* carryRows).at(-1)!;
          const send = carriedSend(yield* carryProjection);
          sends.push({ sent: row.sent, reason: row.reason, text: send.text });
        }
        return sends;
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: fork, ...OLD_RULE },
          }),
        ),
        provideDeterministicTestRuntime,
      );
    return Effect.gen(function* () {
      const today = yield* road(false);
      assert.deepStrictEqual(yield* road(true), today);
      assert.include(today[0]?.text, "Invented safe same-chat summary");
      assert.notInclude(today[1]?.text, "Invented safe same-chat summary");
    });
  });

  it.effect(
    "after a forked outside wake, idle compaction and the next wake cost no more than today",
    () => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.join(yield* run());
          const outside = (yield* carryRows).at(-1)!;
          // A real copy, not a throwaway fresh.
          if (fork) assert.strictEqual(outside.sent, "fork");
          // Whichever turn the chat's saved session now names is the one compaction may summarize.
          const fingerprint = "fixed-part";
          const [seen] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_session_seen`;
          const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
            FROM avalon_wakeups WHERE wakeup_id = ${seen!.wakeupId}`;
          yield* sql`INSERT INTO avalon_cache_parts VALUES (${fingerprint}, ${orgId}, 'owner', ${agentId},
            ${selection.model}, ${latest!.last}, ${latest!.last})`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = ${fingerprint}
            WHERE wakeup_id = ${seen!.wakeupId}`;
          yield* TestClock.adjust("52 minutes");
          let requests = 0;
          const compact = SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
              assert.isTrue(yield* stillDue);
              requests++;
              return {
                status: "completed" as const,
                summary: "PROBE-SUMMARY dispatch has an open rate question.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          yield* compact;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-two"));
          yield* Fiber.join(yield* run());
          const second = (yield* carryRows).at(-1)!;
          return {
            forked: outside.threadId.startsWith(forkPrefix),
            compactions: requests,
            second: {
              sent: second.sent,
              summary: carriedSend(yield* carryProjection).text?.includes("PROBE-SUMMARY") ?? false,
            },
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked);
        // Same events: X may not add a maintenance request, nor a summary to the next send. The
        // next send is today's, or a copy of the still-warm parent, which reads what today writes.
        assert.strictEqual(forked.compactions, today.compactions);
        assert.strictEqual(forked.second.summary, today.second.summary);
        assert.include([today.second.sent, "fork"], forked.second.sent);
      });
    },
  );

  it.effect(
    "a copy that ends while compaction works another chat leaves its parent unsummarized",
    () => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("other-first", "other-direct");
          yield* wake("other-work", "other-direct");
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          // The fixture's provider reports each carried turn as a miss; these read warm.
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          const rows = yield* carryRows;
          for (const start of [rows[0]!, rows[2]!])
            yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
              WHERE wakeup_id = ${start.wakeupId}`;
          const seen = yield* sql<{ wakeupId: string; threadId: string }>`SELECT
            wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_session_seen ORDER BY thread_id`;
          assert.lengthOf(seen, 2);
          for (const [index, one] of seen.entries()) {
            const part = `part-${index}`;
            const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
              FROM avalon_wakeups WHERE wakeup_id = ${one.wakeupId}`;
            yield* sql`INSERT INTO avalon_cache_parts VALUES (${part}, ${orgId}, 'owner', ${agentId},
              ${selection.model}, ${latest!.last}, ${latest!.last})`;
            yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = ${part}
              WHERE wakeup_id = ${one.wakeupId}`;
          }
          const directThread = rows[3]!.threadId;
          const services = yield* Effect.context<
            AvalonEventQueue.AvalonEventQueue | WakeupRunner.WakeupRunner
          >();
          yield* TestClock.adjust("52 minutes");
          const requests: Array<string> = [];
          yield* SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (candidate, _session, stillDue) {
              if (!(yield* stillDue)) return { status: "skipped" as const };
              requests.push(candidate.threadId === directThread ? "direct" : "other");
              // While another chat's compaction is in flight, an outside wake runs for this one.
              if (candidate.threadId !== directThread)
                yield* Effect.gen(function* () {
                  yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
                    forkEvent("outside-one"),
                  );
                  yield* Fiber.join(yield* run());
                }).pipe(Effect.provideContext(services), Effect.orDie);
              return {
                status: "completed" as const,
                summary: "PROBE-SUMMARY dispatch has an open rate question.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          const all = yield* carryRows;
          if (fork)
            assert.include(
              all.find((one) => one.threadId?.startsWith(forkPrefix)),
              { sent: "fork" },
            );
          const outside = all.findLast((one) => one.threadId !== null)!;
          return { forked: outside.threadId.startsWith(forkPrefix), requests, all };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, avalonSessionUpkeep: true, ...OLD_RULE },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked, JSON.stringify(forked.all));
        assert.deepStrictEqual(forked.requests, today.requests);
      });
    },
  );

  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s hours after a forked outside wake costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.join(yield* run());
          const outside = (yield* carryRows).at(-1)!;
          if (fork) assert.strictEqual(outside.sent, "fork");
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${outside.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* TestClock.adjust("2 hours");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            forked: outside.threadId.startsWith(forkPrefix),
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, ...OLD_RULE },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked);
        // Today the outside read resets the chat, so the late turn sends the fresh briefing. A cold
        // carry re-writes that briefing plus the whole old conversation, which today never sends.
        assert.strictEqual(forked.later.sent, today.later.sent, JSON.stringify({ today, forked }));
      });
    },
  );

  it.effect(
    "a clean turn on the parent after a forked outside wake restores idle compaction",
    () => {
      const fixture = outsideFixture();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* wake("tidewater-first");
        yield* wake("tidewater-work");
        const [first] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        assert.include(
          (yield* carryRows).at(-1)!,
          { sent: "fork" },
          JSON.stringify(yield* carryRows),
        );
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        yield* wake("tidewater-after");
        const after = (yield* carryRows).at(-1)!;
        assert.strictEqual(after.sent, "carried", JSON.stringify(yield* carryRows));
        const [seen] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_session_seen`;
        assert.strictEqual(seen!.wakeupId, after.wakeupId);
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
          FROM avalon_wakeups WHERE wakeup_id = ${seen!.wakeupId}`;
        yield* sql`INSERT INTO avalon_cache_parts VALUES ('fixed-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${latest!.last}, ${latest!.last})`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'fixed-part'
          WHERE wakeup_id = ${seen!.wakeupId}`;
        yield* TestClock.adjust("52 minutes");
        let requests = 0;
        yield* SessionCompaction.check({
          now: Clock.currentTimeMillis,
          settings: (yield* ServerSettings.ServerSettingsService).getSettings,
          roster: () => "a".repeat(64),
          request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
            assert.isTrue(yield* stillDue);
            requests++;
            return {
              status: "completed" as const,
              summary: "PROBE-SUMMARY dispatch has an open rate question.",
              usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
            };
          }),
        });
        assert.strictEqual(requests, 1);
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: true, avalonSessionUpkeep: true },
            toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
            beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );
});
