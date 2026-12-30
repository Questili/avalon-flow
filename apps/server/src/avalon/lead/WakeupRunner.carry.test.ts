import * as ServerConfig from "../../config.ts";
import * as ProviderRegistryMock from "../../provider/testUtils/providerRegistryMock.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonWakeupId,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { allTold } from "../bell/bell.testkit.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import { FLOOR_GRANT_TTL_MS } from "../floor/FloorManager.ts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Budget from "./AvalonBudget.ts";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import { OWNER_CHAT_THREAD_PREFIX } from "./sessionAudience.ts";
import * as Memory from "../memory/Memory.ts";
import * as SecretScan from "../memory/secretScan.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import { SESSION_REFUSAL } from "./Audience.ts";
import { fullSessionRefusal } from "./AgentSession.ts";
import { inheritOutside, markOutside, outsideRead } from "./OutsideContent.ts";
import * as TaskWake from "./TaskWake.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import * as DevClock from "../DevClock.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { AvalonSessionContext, AvalonSessionFileProbe } from "./turn/sessionContext.ts";
import { type StoredRecipe } from "../gendocs/workspace.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { WARM_SESSION_MS } from "./sessionCarry.ts";
import * as RefusedModels from "./refusedModels.ts";
import { type ProviderAdapterTurnInput } from "@t3tools/provider-core/server/ProviderAdapter";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as DateTime from "effect/DateTime";
import {
  laneMessage,
  ownerSays,
  run,
  seedCarry,
  harborviewChanged,
  wake,
  seed,
  orgId,
  agentId,
  event,
  selection,
} from "./WakeupRunner.testkit.ts";
import {
  provideDeterministicTestRuntime,
  database,
  harness,
  harnessWith,
  decodeEvent,
  backgroundProvider,
  decodeDeltaStats,
  decodeUsage,
  resolveAgent,
  taskNotice,
  sessions,
  chatLayers,
  readCarryHook,
  carryServices,
  carryHarness,
  OLD_RULE,
  carryRows,
  carryProjection,
  carriedSend,
  longStanding,
} from "./WakeupRunner.suite.testkit.ts";

describe("WakeupRunner (carry)", () => {
  // Every branch of the budget's rule, through the real admission and the real charge. Each row
  // leaves room only for the side it should spend, so the wrong side holds it.
  it.effect.each(
    (
      [
        ["their message in the chat", "message"],
        ["their task change, which names no chat", "task"],
        ["their GitHub review ask", "github"],
        ["a follow-up they started again, from a chat they are not in", "restarted"],
        ["a reminder from a turn their task change woke, in the owner's chat", "woken"],
        ["their routine for a shared chat they have left", "left"],
      ] as const
    ).flatMap(([what, kind]) =>
      (
        [
          ["the owner", "owner"],
          ["a co-owner", "cora"],
          ["a teammate who owns the agent", "tara"],
        ] as const
      ).map(([who, personId]) => [what, who, kind, personId] as const),
    ),
  )("%s, by %s, spends that person's side of the budget", ([, , kind, personId]) =>
    Effect.gen(function* () {
      yield* seed;
      const budget = yield* Budget.AvalonBudget;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-11-08T00:00:00.000Z";
      const teammate = personId === "tara";
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = 'owner'`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
        VALUES (${orgId}, 'tara', 'tara', 'Tara', 'member', ${at}),
          (${orgId}, 'cora', 'cora', 'Cora', 'co_owner', ${at})`;
      yield* sql`UPDATE avalon_agents SET owner_person_id = 'tara' WHERE agent_id = ${agentId}`;
      for (const chat of ["mate-chat", "shared"])
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${chat}, ${orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('owner-chat-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', ${at})`;
      yield* budget.set([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
        orgId,
        limits: teammate
          ? { leadUnits: 0, workerUnits: 0, teammateUnits: 1000 }
          : { leadUnits: 1000, workerUnits: 1000, teammateUnits: 0 },
      });
      const base = {
        orgId,
        agentId,
        eventId: "asks",
        receivedAt: at,
        dedupeKey: "asks",
        provenance: { _tag: "system" },
      } as const;
      const due = (chatId: string) =>
        ({
          ...base,
          _tag: "deferral.due",
          subject: { type: "scheduled_task", itemId: "schedule-item", runId: "fire-1" },
          lateByMs: 0,
          origin: { agentId, chatId, personId },
        }) as const;
      if (kind === "message") {
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${`owner-chat-${personId}`}, ${orgId}, 'owner-chat', 'person', ${personId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('asks', ${orgId}, 'owner-chat', 1, 'human', ${personId}, ${`owner-chat-${personId}`},
            'member', 'text', 'Invented question', '[]', 'posted', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
      }
      if (kind === "left")
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES (${`shared-${personId}`}, ${orgId}, 'shared', 'person', ${personId}, 'member', ${at}, ${at})`;
      yield* queue.enqueue(
        kind === "message"
          ? laneMessage("asks", "owner-chat", personId, `owner-chat-${personId}`)
          : decodeEvent(
              kind === "task"
                ? ({
                    ...base,
                    _tag: "record.changed",
                    provenance: { _tag: "human", personId, memberId: `direct-${personId}` },
                    recordId: "record-1",
                    key: "W-1",
                    seq: 1,
                    reason: "assigned",
                  } as const)
                : kind === "github"
                  ? ({
                      ...base,
                      _tag: "github",
                      deliveryId: "asks",
                      eventName: "pull_request",
                      repo: "invented/repo",
                      summary: "Review asked for",
                      askedBy: personId,
                    } as const)
                  : due(
                      kind === "restarted"
                        ? "mate-chat"
                        : kind === "woken"
                          ? "owner-chat"
                          : "shared",
                    ),
            ),
      );
      if (kind === "github") {
        // Past admission, an asked-for review checks GitHub, which this harness doesn't answer, so
        // it ends there unrun; a held one would still be queued.
        const running = yield* run();
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(
          yield* sql`SELECT state, budget_deferred AS held FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'asks'`,
          [{ state: "expired", held: 0 }],
        );
        yield* Fiber.interrupt(running);
      } else {
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT state, budget_deferred AS held FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'asks'`,
          [{ state: "done", held: 0 }],
        );
      }
      // Some of these end without a turn of their own (nothing to run): charge one that held it.
      const charged = AvalonWakeupId.make("charged");
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
        VALUES (${orgId}, ${charged}, ${agentId}, 'cheap', 0, 'completed', '["asks"]')`;
      yield* sql`UPDATE avalon_events SET wakeup_id = ${charged} WHERE org_id = ${orgId} AND event_id = 'asks'`;
      yield* budget.charge({
        orgId,
        wakeupId: charged,
        usage: [
          {
            providerTurnId: "turn",
            usedTokens: 30,
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              hasSubagents: false,
              inputTokens: 20,
              cachedInputTokens: 5,
              outputTokens: 10,
            },
          },
        ],
      });
      assert.deepStrictEqual(
        yield* sql`SELECT teammate FROM avalon_budget_charges WHERE org_id = ${orgId} AND wakeup_id = ${charged}`,
        [{ teammate: teammate ? 1 : 0 }],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each([["removed from the catalog"], ["still listed after a refusal"]] as const)(
    "starts on the company default when a model is %s",
    ([reason]) =>
      Effect.gen(function* () {
        const removed = { ...selection, model: "invented-model-no-longer-offered" };
        const listed = (model: string) => ({
          slug: model,
          name: model,
          isCustom: false,
          capabilities: null,
        });
        const provider = {
          ...backgroundProvider,
          models: [
            listed(selection.model),
            ...(reason === "still listed after a refusal" ? [listed(removed.model)] : []),
          ],
        };
        const registry = ProviderRegistryMock.layer([provider]);
        const refusals = RefusedModels.layer.pipe(Layer.provideMerge(chatLayers));
        yield* Effect.gen(function* () {
          yield* TestClock.setTime(12 * 60 * 60_000);
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* sql`UPDATE avalon_leads SET models_json = ${JSON.stringify(removed)} WHERE org_id = ${orgId}`;
          yield* sql`INSERT INTO avalon_agent_defaults (org_id, models_json)
          VALUES (${orgId}, ${JSON.stringify(selection)})`;
          if (reason === "still listed after a refusal")
            yield* (yield* RefusedModels.AvalonRefusedModels).refused({
              orgId,
              selection: removed,
              kind: "provider",
            });
          for (const id of ["first-model", "second-model"]) {
            const ask = yield* ownerSays(id);
            yield* sql`UPDATE avalon_chats SET last_seq = (SELECT seq FROM avalon_messages
              WHERE org_id = ${orgId} AND message_id = ${id})
              WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
            yield* queue.enqueue(ask);
            yield* Fiber.join(yield* run());
          }
          const wakes = yield* sql<{ threadId: ThreadId; status: string }>`
          SELECT DISTINCT thread_id AS "threadId", status FROM avalon_wakeups WHERE org_id = ${orgId}`;
          assert.strictEqual(wakes[0]?.status, "completed");
          const { runs } = yield* threads.getThreadRecords(wakes[0]!.threadId, ["runs"]);
          assert.deepStrictEqual(
            runs.map((one) => [one.modelSelection.model, one.status]),
            [
              [selection.model, "completed"],
              [selection.model, "completed"],
            ],
          );
          const told = yield* allTold;
          assert.lengthOf(told, 1);
          assert.include(told[0]!, removed.model);
        }).pipe(Effect.provide(harnessWith({}, Layer.mergeAll(registry, refusals))));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "runs two wake-ups on one T3 thread with distinct provider threads and captures only each run's usage",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        for (const id of ["first", "second"]) {
          yield* queue.enqueue(event(id));
          yield* Fiber.join(yield* run());
        }
        const rows = yield* sql<{
          thread_id: string;
          tokens_json: string;
          wakeup_id: string;
          model: string;
        }>`SELECT thread_id, tokens_json, wakeup_id, model FROM avalon_wakeups ORDER BY started_at`;
        assert.strictEqual(rows.length, 2);
        assert.isTrue(rows.every((row) => row.model === "claude-opus-4-6"));
        assert.strictEqual(rows[0]?.thread_id, rows[1]?.thread_id);
        assert.match(rows[0]!.wakeup_id, /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        const threads = yield* ThreadManagement.ThreadManagementService;
        const projection = yield* threads.getThreadProjection(ThreadId.make(rows[0]!.thread_id));
        assert.strictEqual(projection.runs.length, 2);
        assert.notEqual(projection.runs[0]?.providerThreadId, projection.runs[1]?.providerThreadId);
        assert.strictEqual(projection.providerThreads.length, 2);
        for (const row of rows) {
          const usage = yield* decodeUsage(row.tokens_json);
          assert.deepStrictEqual(usage, [
            { turnTokenUsage: { inputTokens: 20, cachedInputTokens: 5, outputTokens: 10 } },
          ]);
        }
        const charged = yield* sql<{
          units: number;
          tokens_json: string;
        }>`SELECT units, tokens_json FROM avalon_budget_charges WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        assert.strictEqual(charged.length, 2);
        assert.isTrue(charged.every((charge) => charge.units === 55.5));
        assert.deepStrictEqual(
          charged.map((charge) => charge.tokens_json).toSorted(),
          rows.map((row) => row.tokens_json).toSorted(),
        );
        assert.strictEqual((yield* (yield* Budget.AvalonBudget).get(orgId)).leadUnits, 111);
        assert.include(yield* resolveAgent(projection.thread.id).pipe(Effect.flip), {
          reason: "not_allowed",
        });
        assert.isTrue((yield* AvalonIdentity.AvalonIdentity).isAgentThread(projection.thread.id));
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
          { state: "done" },
          { state: "done" },
        ]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each([
    { kind: "direct", closed: false },
    { kind: "team_group", closed: false },
    { kind: "team_group", closed: true },
  ] as const)(
    "re-arms a lapsed $kind grant only for an open run (closed=$closed)",
    ({ kind, closed }) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const repo = yield* AvalonChatRepository.AvalonChatRepository;
          const floor = yield* Floor.AvalonFloor;
          const at = "2026-11-08T00:00:00.000Z";
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
            VALUES ('direct', 'org', ${kind}, ${kind === "direct" ? "owner:lead" : null}, 1, ${at})`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
            VALUES ('owner-member', 'org', 'direct', 'person', 'owner', 'owner', ${at})`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
            VALUES ('lead-member', 'org', 'direct', 'agent', 'lead', 'member', ${at})`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES ('hi', 'org', 'direct', 1, 'human', 'owner', 'owner-member', 'owner', 'text', 'hi', '[]',
              'posted', ${at})`;
          const scope = { orgId, chatId: AvalonChatId.make("direct") };
          const chat = Option.getOrThrow(yield* repo.getChat(scope));
          const message = Option.getOrThrow(
            yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make("hi") }),
          );
          yield* floor.open(message, chat);
          // The post-time grant lapses while the server is down, before catch-up enqueues it.
          yield* TestClock.adjust(FLOOR_GRANT_TTL_MS + 60_000);
          if (closed)
            yield* sql`UPDATE avalon_floor_runs SET state = 'closed'
              WHERE org_id = ${orgId} AND chat_id = ${scope.chatId}`;
          const grantExpiry = sql<{ expires_at: number }>`SELECT expires_at FROM avalon_floor_grants
          WHERE org_id = ${orgId} AND agent_id = ${agentId} ORDER BY expires_at`;
          const expired = yield* grantExpiry;
          assert.lengthOf(expired, 1);
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            decodeEvent({
              _tag: "chat.message",
              orgId,
              agentId,
              eventId: "catch-up-hi",
              receivedAt: at,
              dedupeKey: "chat-message:hi:lead",
              provenance: { _tag: "human", personId: "owner", memberId: "owner-member" },
              chatId: "direct",
              messageId: "hi",
            }),
          );
          const fiber = yield* run();
          yield* Deferred.await(entered);
          if (closed) {
            assert.deepStrictEqual(yield* grantExpiry, expired);
            yield* Deferred.succeed(hold, undefined);
            yield* Fiber.join(fiber);
            return;
          }
          const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          const identity = yield* resolveAgent(ThreadId.make(lead!.thread_id));
          // The renewed grant lasts as long as the wake-up, so a reply 10 minutes in still lands.
          yield* TestClock.adjust("10 minutes");
          if (kind === "team_group") {
            yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
              VALUES ('other-group', ${orgId}, 'team_group', 0, ${at})`;
            const other = Option.getOrThrow(
              yield* repo.getChat({ orgId, chatId: AvalonChatId.make("other-group") }),
            );
            assert.include(yield* floor.authorize(identity, other, "answer").pipe(Effect.flip), {
              reason: "floor_not_granted",
            });
          }
          const { runId } = yield* floor.authorize(identity, chat, "answer");
          assert.isNotNull(runId);
          // The wake-up keeps the grant for its run: its next post is the same agent turn.
          assert.strictEqual((yield* floor.authorize(identity, chat, "evidence")).runId, runId);
          // A used grant is never re-armed, whatever deadline is asked for.
          const before = yield* grantExpiry;
          yield* floor.renew({
            orgId,
            agentId,
            messageIds: [AvalonMessageId.make("hi")],
            until: Number.MAX_SAFE_INTEGER,
          });
          assert.deepStrictEqual(yield* grantExpiry, before);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(Floor.layer, AvalonChatRepository.layer).pipe(
              Layer.provideMerge(harness({ entered, hold })),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a carried turn sends only the message, with the change list in the hook, and continues the session",
    () => {
      const reads: Array<string | undefined> = [];
      const beforeTurn = (input: ProviderAdapterTurnInput) =>
        Effect.gen(function* () {
          const context = yield* AvalonSessionContext;
          reads.push(context.take(input.threadId));
        }).pipe(Effect.provide(AvalonSessionContext.layer));
      return Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        yield* wake("tidewater-second");
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const { run, text } = carriedSend(yield* carryProjection);
        assert.notStrictEqual(run.freshContext, true);
        assert.strictEqual(text, "Tidewater message");
        assert.include(reads[1], "Harborview Cold Storage");
        assert.strictEqual(reads[0], undefined);
      }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
    },
  );

  it.live("editor save: the wake completes and keeps the session (carried via changedItems)", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const outcomes = yield* Queue.unbounded<void>();
      const recovery = Layer.succeed(Memory.MemoryRecoveryHooks, {
        notify: () => Effect.void,
      });
      const config = Layer.succeed(MemoryConfig.MemoryConfig, {
        baseDirectory: root,
        repositories: [{ orgId, repoUrl: "local", path: "fixture" }],
      });
      const memoryLayer = Memory.layer.pipe(Layer.provide(recovery));
      let memory: Memory.Memory["Service"] | undefined;
      let saver: Writer.MemoryWriter["Service"] | undefined;
      let rules = "";
      const writer = Layer.effect(
        Writer.MemoryWriter,
        Effect.gen(function* () {
          const real = yield* Writer.MemoryWriter;
          saver = real;
          return {
            ...real,
            commitWakeup: (commitOrgId, wakeupId, outcome) =>
              real
                .commitWakeup(commitOrgId, wakeupId, outcome)
                .pipe(Effect.tap(() => Queue.offer(outcomes, undefined))),
          };
        }),
      ).pipe(
        Layer.provide(Writer.layer),
        Layer.provide(
          Layer.succeed(Writer.MemoryWriterHooks, {
            notify: () => Effect.void,
          }),
        ),
        Layer.provide(
          Layer.succeed(Writer.MemoryWriterAuthority, {
            resolve: (authOrgId, wakeupId) =>
              Effect.succeed({
                orgId: authOrgId,
                wakeupId,
                agentId,
                level: "L1",
                timeZone: "UTC",
                startedAt: "2026-11-08T00:00:00.000Z",
                eventIds: [],
                sources: new Map(),
              }),
          }),
        ),
        Layer.provide(
          memoryLayer.pipe(
            Layer.tap((context) =>
              Effect.sync(() => {
                memory = Context.get(context, Memory.Memory);
              }),
            ),
          ),
        ),
        Layer.provide(recovery),
        Layer.provide(SecretScan.layer),
        Layer.provide(config),
        Layer.provide(NodeServices.layer),
      );
      const reads: string[] = [];
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        // Seed initial standing rules
        const initialBook = yield* saver!.readRulesBook(orgId);
        yield* saver!.saveRulesBook(
          { orgId, revision: initialBook.revision, text: "Use the first ledger.\n" },
          Effect.succeed("Rhea"),
        );
        for (const chat of ["direct", "private"]) {
          yield* wake(`fixture-editor-${chat}-first`, chat);
          yield* Queue.take(outcomes);
        }
        const book = yield* saver!.readRulesBook(orgId);
        yield* saver!.saveRulesBook(
          { orgId, revision: book.revision, text: "Use the editor's ledger." },
          Effect.succeed("Rhea"),
        );
        for (const chat of ["direct", "private"]) {
          yield* wake(`fixture-editor-${chat}-second`, chat);
          yield* Queue.take(outcomes);
        }
        const rows = yield* carryRows;
        assert.lengthOf(rows, 4);
        for (const [first, second] of [
          [0, 2],
          [1, 3],
        ] as const)
          assert.deepInclude(rows[second], {
            threadId: rows[first]!.threadId,
            status: "completed",
            sent: "carried",
            reason: null,
          });
        assert.notStrictEqual(rows[0]!.threadId, rows[1]!.threadId);
        for (const row of rows) assert.isTrue(row.threadId.startsWith(OWNER_CHAT_THREAD_PREFIX));
        assert.lengthOf(reads, 2);
        for (const note of reads) {
          assert.match(
            note,
            /^# Standing rules changed since your previous turn\n\nThe owner's standing rules changed at /m,
          );
          assert.include(note, `They are now, in full: "Use the editor's ledger." This replaces`);
          assert.notInclude(note, "Use the first ledger.");
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            writer,
            prepare: (prepOrgId, wakeupId) =>
              Effect.gen(function* () {
                if (memory === undefined) return yield* Effect.die("No real memory service");
                const pin = yield* memory.prepareWakeup(prepOrgId, wakeupId);
                rules = (yield* memory.readPromptSnapshot(prepOrgId, pin.head)).rules;
                return pin;
              }),
            memoryChanges: {
              changedItems: (...args) =>
                memory?.changedItems?.(...args) ?? Effect.die("No real memory service"),
              standingChange: (...args) =>
                memory?.standingChange(...args) ?? Effect.die("No real memory service"),
            },
            standingRules: () => rules,
            beforeTurn: ({ threadId, runOrdinal }) =>
              runOrdinal === 2
                ? readCarryHook(threadId).pipe(
                    Effect.tap((note) => Effect.sync(() => reads.push(note))),
                    Effect.asVoid,
                  )
                : Effect.void,
          }),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped, provideDeterministicTestRuntime),
  );

  it.effect.each([
    ["", "Use the ISO currency code.", 'They are, in full: "Use the ISO currency code."'],
    [
      "Use the ISO currency code.",
      "Write currency codes first.",
      'They are now, in full: "Write currency codes first." This replaces every standing rule you read earlier in this session.',
    ],
    ["Use the ISO currency code.", longStanding, JSON.stringify(longStanding)],
    [
      "Use the ISO currency code.",
      "",
      "No standing rule applies now, including those you read earlier in this session.",
    ],
    [
      "Use the ISO currency code.",
      "Write currency codes first.",
      'They are now, in full: "Write currency codes first." This replaces every standing rule you read earlier in this session.',
      "private",
    ],
  ] as const)(
    "a standing change carries the whole new document, with no old wording or actor",
    ([before, after, note, chat]) => {
      let rules: string = before;
      const reads: string[] = [];
      const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
        runOrdinal === 2
          ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))))
          : Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (chat !== undefined)
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        yield* wake("tidewater-first", chat);
        rules = after;
        yield* wake("tidewater-second", chat);
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        // The stamp's name is a git author string the pusher chose, so the line names no one.
        assert.match(
          reads[0]!,
          /^# Standing rules changed since your previous turn\n\nThe owner's standing rules (changed|were added|were withdrawn) at /m,
        );
        assert.notInclude(reads[0], "Rhea");
        assert.include(reads[0], note);
        if (before !== "") assert.notInclude(reads[0], before);
        assert.notMatch(reads[0]!, /^> .*The owner's standing rules/m);
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn, standingRules: () => rules })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "a rule note past the hook's bound goes in the turn's message, still outside every quote",
    () => {
      let rules = "Use the ISO currency code.";
      const reads: string[] = [];
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))));
      return Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        const oldRules = rules;
        rules = `${"Fit all stored words. ".repeat(525)}Final part of the rule.`;
        yield* wake("tidewater-second");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        assert.strictEqual(reads.at(-1), "");
        const text = carriedSend(yield* carryProjection).text!;
        assert.match(
          text,
          /^# Standing rules changed since your previous turn\n\nThe owner's standing rules changed at /m,
        );
        assert.include(text, `They are now, in full: ${JSON.stringify(rules)}`);
        assert.notInclude(text, oldRules);
        assert.notMatch(text, /^> .*The owner's standing rules/m);
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn, standingRules: () => rules })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each(["recipe", "zone"] as const)(
    "a %s definition change continues the session with its line",
    (kind) => {
      let recipes: ReadonlyArray<StoredRecipe> = [];
      const reads: string[] = [];
      const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
        runOrdinal === 2
          ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))))
          : Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (kind === "zone")
          yield* sql`INSERT INTO avalon_trigger_settings VALUES
            (${orgId}, 'America/Chicago', '08:30', '18:30', '03:00', 0, 1, '09:00', '[]')`;
        yield* wake("tidewater-first");
        if (kind === "zone")
          yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'Asia/Kolkata'`;
        if (kind === "recipe")
          recipes = [
            {
              name: "dispatch",
              kind: "typst",
              title: "Dispatch",
              description: "",
              sensitive: false,
              inputs: [],
              computed: [],
              sheets: [],
              workbook: null,
              outputs: [],
              instructions: "Text from an example must not reach a note.",
              files: [],
              commit: "a".repeat(40),
              changed: { _tag: "starter" },
              changedAt: yield* Clock.currentTimeMillis,
            },
          ];
        yield* wake("tidewater-second");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const expected = {
          recipe: ['recipe "dispatch": added', "typst", "inputs: none"],
          zone: ["the owner's time zone: changed", "Asia/Kolkata", "America/Chicago"],
        }[kind];
        for (const part of expected) assert.include(reads[0], JSON.stringify(part).slice(1, -1));
        assert.notInclude(reads[0], "Text from an example");
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn }, undefined, () => recipes)),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("continues after more than 40 changed index lines with the overflow sentence", () => {
    let index = "Invented index";
    let note = "";
    const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
      runOrdinal === 2
        ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => (note = text))))
        : Effect.void;
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      index += Array.from({ length: 41 }, (_, i) => `\nNew memory ${i}`).join("");
      yield* wake("tidewater-second");
      assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
      assert.include(
        note,
        "More than 40 memory index lines changed since your previous turn; search memory for what you need.",
      );
    }).pipe(
      Effect.provide(carryHarness({ beforeTurn, memoryIndex: () => index })),
      provideDeterministicTestRuntime,
    );
  });

  // Only the rulebook has a note; every other standing part a session was briefed with still ends it.
  it.effect.each([
    [
      '- Standing permissions from the owner: "Pay Harborview invoices under $500".',
      "- Standing permissions from the owner: none.",
    ],
    ['- "Meera": co-owner', '- "Meera": member'],
  ] as const)("a standing part besides the rules still starts fresh (%s)", ([before, after]) => {
    let part: string = before;
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      part = after;
      yield* wake("tidewater-second");
      assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "standing" });
      assert.deepStrictEqual(yield* sessions(), [1, 2]);
    }).pipe(
      Effect.provide(carryHarness({ standingParts: () => [part] })),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "a carried turn after a sensitive read continues the session and is marked before it runs",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        let calls = 0;
        const beforeTurn = () =>
          Effect.suspend(() =>
            ++calls === 2
              ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(hold)))
              : Effect.void,
          );
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          yield* wake("tidewater-first");
          const [first] = yield* carryRows;
          yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
          VALUES (${orgId}, ${first!.wakeupId}, 1)`;

          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            yield* ownerSays("tidewater-second", "direct"),
          );
          const fiber = yield* run();
          yield* Deferred.await(entered);
          const next = (yield* carryRows).at(-1)!;
          const markedBeforeTurn = yield* turnSensitive(orgId, next.wakeupId);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);

          assert.deepStrictEqual(yield* sessions(), [1, 1], `carry refusal: ${next.reason}`);
          assert.strictEqual(next.sent, "carried");
          assert.isNull(next.reason);
          assert.isTrue(markedBeforeTurn);
        }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
      }),
  );

  it.effect.each([
    ["a wake that starts with outside mail continues a clean session", "mail"],
    ["an approved draft's own wake starts fresh for marked", "draft"],
  ] as const)("%s", ([, source]) => {
    return Effect.gen(function* () {
      let show = false;
      let firstCall: string | undefined;
      let sensitiveAtFirstCall = false;
      const sql = yield* SqlClient.SqlClient;
      const prepare: Memory.Memory["Service"]["prepareWakeup"] = (orgId, wakeupId) =>
        Effect.gen(function* () {
          if (show && wakeupId !== undefined) {
            if (source === "mail") yield* markOutside({ orgId, wakeupId }, "check-in");
            else
              yield* sql`UPDATE avalon_events SET json = json_set(json, '$.subject.approved', json('true'))
                WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          }
          return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        Effect.gen(function* () {
          if (!show) return;
          firstCall = yield* fullSessionRefusal(threadId);
          const [running] = yield* sql<{ wakeupId: AvalonWakeupId }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE thread_id = ${threadId}
                AND status = 'running'`;
          sensitiveAtFirstCall = yield* turnSensitive(orgId, running!.wakeupId);
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      yield* Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        const [first] = yield* carryRows;
        yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
            VALUES (${orgId}, ${first!.wakeupId}, 1)`;
        show = true;
        yield* wake("tidewater-mail");
        const [, next] = yield* carryRows;
        if (source === "mail") {
          assert.strictEqual(next?.sent, "carried");
          assert.isNull(next?.reason);
          assert.deepStrictEqual(yield* sessions(), [1, 1]);
          assert.strictEqual(firstCall, SESSION_REFUSAL.outside);
          assert.isTrue(sensitiveAtFirstCall);
        } else {
          assert.include(next, { sent: "fresh", reason: "marked", markSource: "approved_draft" });
          show = false;
          yield* sql`UPDATE avalon_events SET wakeup_id = NULL WHERE wakeup_id = ${next!.wakeupId}`;
          yield* wake("tidewater-after-draft");
          assert.include((yield* carryRows).at(-1), {
            sent: "fresh",
            reason: "marked",
            markSource: "approved_draft",
          });
          assert.deepStrictEqual(yield* sessions(), [1, 2, 3]);
        }
      }).pipe(
        Effect.provide(
          carryHarness({ prepare, beforeTurn, database, settings: { avalonSessionFork: false } }),
        ),
      );
    }).pipe(Effect.provide(database), provideDeterministicTestRuntime);
  });

  it.effect.each([
    [
      "the wake after an outside read starts fresh for marked, even when it starts clean",
      "completed",
      "intact",
    ],
    ["a mail wake that is aborted still ends the session", "released", "aborted"],
    ["a mail wake that fails still ends the session", "failed", "unstamped"],
    ["a mail wake that is stopped still ends the session", "interrupted", "unstamped"],
    ["a mail wake that is released and retried still ends the session", "released", "retry"],
    ["a mail wake that is cut off by a restart still ends the session", "interrupted", "restart"],
    ["a released mail wake from a fresh session still ends that session", "released", "fresh"],
    ["an aborted clean wake ends the session", "released", "clean-abort"],
    [
      "an earlier mail wake without a carry stamp still marks its provider session",
      "completed",
      "older",
    ],
  ] as const)("%s, under the host's old rule", ([, status, scenario]) =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      if (scenario === "fresh") {
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
          cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
        yield* TestClock.adjust(WARM_SESSION_MS + 1);
      }
      yield* wake("tidewater-mail");
      if (scenario === "older") {
        yield* wake("tidewater-newer");
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1]);
      }
      const [, mail] = yield* carryRows;
      const aborted = scenario === "aborted" || scenario === "clean-abort";
      const dirty = scenario !== "clean-abort";
      if (dirty) yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
      yield* sql`UPDATE avalon_wakeups SET status = ${status},
        aborted_at = ${aborted ? 1 : null},
        carry_json = CASE WHEN ${scenario !== "intact" && scenario !== "fresh" && scenario !== "clean-abort"}
          THEN NULL ELSE json_remove(carry_json, '$.outsideAtBuild') END
        WHERE wakeup_id = ${mail!.wakeupId}`;
      if (scenario === "restart") {
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.bootId', 'older')
          WHERE org_id = ${orgId}`;
        yield* (yield* AvalonSessionContext).forget(mail!.threadId);
      }
      if (scenario === "retry") {
        yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, attempts = 1,
          not_before = NULL, replied_at = NULL
          WHERE org_id = ${orgId} AND event_id = 'tidewater-mail'`;
        yield* Fiber.join(yield* run());
      } else yield* wake("tidewater-clean");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, {
        reason: dirty ? "marked" : "ended",
        sent: "fresh",
        markSource: dirty ? "earlier_outside" : null,
      });
      assert.deepStrictEqual(
        yield* sessions(),
        scenario === "fresh" ? [1, 2, 3] : scenario === "older" ? [1, 1, 1, 2] : [1, 1, 2],
      );
      if (scenario !== "retry")
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
    }).pipe(
      Effect.provide(
        carryHarness({
          beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
          settings: OLD_RULE,
        }),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each(["missing company time", "old stamp"] as const)(
    "a small session does not need the old company-clock stamp (%s)",
    (legacy) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-old");
        const [old] = yield* carryRows;
        if (legacy === "missing company time")
          yield* sql`UPDATE avalon_wakeups SET last_request_avalon_at = NULL WHERE wakeup_id = ${old!.wakeupId}`;
        else
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_remove(carry_json, '$.ageClock')
            WHERE wakeup_id = ${old!.wakeupId}`;
        yield* wake("tidewater-fresh");
        yield* wake("tidewater-follow-up");
        const [, fresh, next] = yield* carryRows;
        assert.include(fresh, { reason: null, sent: "carried" });
        assert.include(next, { reason: null, sent: "carried" });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1]);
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
    "a mail wake released and retried twice still ends its session, under the old rule",
    () => {
      let database: SqlClient.SqlClient | undefined;
      // As the prompt does (`LeadPrompt.build`): a claimed event's outside stamp marks its wake.
      const prepare: Memory.Memory["Service"]["prepareWakeup"] = (org, wakeupId) =>
        Effect.gen(function* () {
          if (database !== undefined && wakeupId !== undefined) {
            const claimed = yield* database<{ eventId: string }>`SELECT event_id AS "eventId"
            FROM avalon_events WHERE org_id = ${org} AND wakeup_id = ${wakeupId}`;
            yield* inheritOutside({
              orgId: org,
              wakeupId,
              eventIds: claimed.map((row) => row.eventId),
            }).pipe(Effect.provideService(SqlClient.SqlClient, database));
          }
          return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
        }).pipe(Effect.orDie);
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        database = sql;
        yield* wake("tidewater-first");
        yield* wake("tidewater-mail");
        const [, mail] = yield* carryRows;
        assert.strictEqual(mail?.sent, "carried");
        yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
        const retry = Effect.gen(function* () {
          const last = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET status = 'released' WHERE wakeup_id = ${last.wakeupId}`;
          yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, attempts = 1,
          not_before = NULL, replied_at = NULL
          WHERE org_id = ${orgId} AND event_id = 'tidewater-mail'`;
          yield* Fiber.join(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const firstRetry = yield* retry;
        assert.include(firstRetry, {
          sent: "fresh",
          reason: "marked",
          markSource: "earlier_outside_mid_turn",
        });
        for (const attempt of [firstRetry, yield* retry]) {
          assert.include(attempt, { sent: "fresh", reason: "marked" });
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: attempt.wakeupId }));
        }
        yield* wake("tidewater-clean");
        yield* wake("tidewater-follow-up");
        const [clean, followUp] = (yield* carryRows).slice(-2);
        assert.include(clean, { sent: "fresh", reason: "marked", markSource: "earlier_outside" });
        assert.include(followUp, { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 2, 3, 4, 4]);
      }).pipe(
        Effect.provide(
          carryHarness({ prepare, settings: { avalonSessionFork: false, ...OLD_RULE } }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a session past the history bound starts fresh when its mail wake lies beyond it", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      yield* wake("tidewater-mail");
      const [first, mail] = yield* carryRows;
      yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
      // The mail wake becomes the session's oldest member and the clean first wake its latest.
      yield* sql`UPDATE avalon_wakeups SET started_at = started_at - 1000000, last_request_at = 1
        WHERE wakeup_id = ${mail!.wakeupId}`;
      yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
        INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
          event_ids, kind, carry_json, last_request_at, last_request_avalon_at)
        SELECT 'bound-' || i, w.org_id, w.agent_id, w.thread_id, w.model, w.started_at - 1000 - i,
          'completed', '[]', 'upkeep', w.carry_json, 1 + i, 1 + i
        FROM avalon_wakeups w, n WHERE w.wakeup_id = ${first!.wakeupId}`;
      yield* wake("tidewater-next");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, { sent: "fresh", reason: "foreign_run" });
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "an already-adopted outside-marked run stays on its thread and marks it, under the old rule",
    () =>
      Effect.gen(function* () {
        const held = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          yield* wake("tidewater-first");
          const [asked] = yield* carryRows;
          yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
            VALUES (${orgId}, ${asked!.wakeupId}, 1)`;
          const first = yield* carryProjection;
          const task = yield* taskNotice(first.thread.id, first.runs[0]!, "tidewater");
          yield* wake("tidewater-mail");
          const [clean, mail] = yield* carryRows;
          yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "file");
          assert.include(mail, { sent: "carried", reason: null });
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: mail!.wakeupId }));
          const { run: notice, message } = yield* task.dispatch;
          assert.strictEqual(notice.providerThreadId, first.runs[0]!.providerThreadId);
          yield* (yield* TaskWake.make).enqueue(message);
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* threads
            .streamStoredEventsFrom({
              threadId: first.thread.id,
              afterSequence: 0,
              eventType: "provider-turn.updated",
            })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "provider-turn.updated" &&
                  event.payload.ordinal === notice.ordinal &&
                  event.payload.status === "running",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          const active = yield* run();
          const [claim] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_wakeups WHERE status = 'running' AND run_id = ${notice.id}`;
          assert.isDefined(claim);
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: claim!.wakeupId }));
          assert.isTrue(yield* turnSensitive(orgId, claim!.wakeupId));
          assert.strictEqual(yield* fullSessionRefusal(first.thread.id), SESSION_REFUSAL.outside);
          yield* Deferred.succeed(held, undefined);
          yield* Fiber.join(active);
          const continued = (yield* carryRows).at(-1)!;
          assert.include(continued, {
            wakeupId: claim!.wakeupId,
            threadId: first.thread.id,
            outsideAtBuild: 1,
          });
          const stamps = yield* sql<{ wakeupId: string; sessionStart: string }>`
            SELECT wakeup_id AS "wakeupId", json_extract(carry_json, '$.sessionStart') AS "sessionStart"
            FROM avalon_wakeups WHERE wakeup_id IN (${clean!.wakeupId}, ${continued.wakeupId})`;
          assert.strictEqual(new Set(stamps.map((row) => row.sessionStart)).size, 1);
          yield* wake("tidewater-after");
          const after = (yield* carryRows).at(-1)!;
          assert.include(after, { sent: "fresh", reason: "marked", markSource: "earlier_outside" });
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
          assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2]);
        }).pipe(
          Effect.provide(
            carryHarness({
              holdRunning: (ordinal) => (ordinal === 3 ? held : undefined),
              settings: OLD_RULE,
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a change list over 9,000 characters goes inside the message", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged(40);
      yield* wake("tidewater-second");
      const { run, text } = carriedSend(yield* carryProjection);
      assert.notStrictEqual(run.freshContext, true);
      assert.include(text, "Harborview Cold Storage");
      assert.isAbove(text!.length, 9_000);
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect.each([
    ["file removed", "no_file"],
    ["marked under the old rule", "marked"],
    ["cold large", "cold_large"],
    ["uncaptured", "changes"],
    ["source failure", "changes"],
    ["snapshot", "unseen"],
    ["instructions", "instructions"],
    ["model", "model"],
    ["tool_list", "tool_list"],
  ] as const)(
    "a refused carry starts a fresh session with the full prompt (%s)",
    ([scenario, reason]) => {
      let rules = "Invented standing";
      let present = true;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        switch (scenario) {
          case "file removed":
            present = false;
            break;
          case "marked under the old rule":
            rules = "New company standing rule";
            yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
              SELECT org_id, wakeup_id, 1, 'mail' FROM avalon_wakeups WHERE org_id = ${orgId}`;
            break;
          case "cold large":
            yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
              cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
            yield* TestClock.adjust(WARM_SESSION_MS + 1);
            break;
          case "uncaptured":
            yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.cursorCaptured', json('false'))
              WHERE org_id = ${orgId}`;
            break;
          case "source failure":
            yield* sql`CREATE TABLE avalon_engine_record_notes (unreadable TEXT)`;
            break;
          case "snapshot":
            yield* sql`UPDATE avalon_session_seen SET snapshot_json = json_remove(snapshot_json, '$.seen')`;
            break;
          case "instructions":
          case "model":
            yield* sql`UPDATE avalon_wakeups SET standing_key = json_set(standing_key, ${`$.${scenario}`}, 'different')
              WHERE org_id = ${orgId}`;
            break;
          case "tool_list":
            yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.toolListSha', 'different')
              WHERE org_id = ${orgId}`;
            break;
        }
        yield* wake("tidewater-second");
        const fresh = (yield* carryRows).at(-1);
        assert.strictEqual(fresh?.reason, reason);
        if (scenario === "marked under the old rule")
          assert.strictEqual(fresh?.markSource, "earlier_outside_mid_turn");
        assert.strictEqual(fresh?.sent, "fresh");
        assert.deepStrictEqual(yield* sessions(), [1, 2]);
        const sent = carriedSend(yield* carryProjection);
        assert.isTrue(sent.run.freshContext);
        assert.strictEqual(sent.text, "Wake up");
      }).pipe(
        Effect.provide(
          carryHarness(
            {
              standingRules: () => rules,
              settings: scenario === "marked under the old rule" ? OLD_RULE : {},
            },
            undefined,
            undefined,
            Layer.succeed(AvalonSessionFileProbe, { present: () => Effect.sync(() => present) }),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("with the switch off, every turn is fresh with the full prompt", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      const [first] = yield* carryRows;
      yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
        VALUES (${orgId}, ${first!.wakeupId}, 1)`;
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      const projection = yield* carryProjection;
      assert.deepStrictEqual(yield* sessions(), [1, 2]);
      assert.deepStrictEqual(
        projection.messages.filter(({ role }) => role === "user").map(({ text }) => text),
        ["Wake up", "Wake up"],
      );
      const next = (yield* carryRows).at(-1)!;
      assert.isFalse(yield* turnSensitive(orgId, next.wakeupId));
      const delta = next.delta;
      assert.isString(delta);
      const stats = yield* decodeDeltaStats(delta);
      assert.isAbove(stats.chars, 0);
      assert.include(stats, { lines: 1, overflow: false, beside: false });
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: false } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("the switch-off shadow skips a costly cold turn", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
        cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
      yield* TestClock.adjust(WARM_SESSION_MS + 1);
      yield* harborviewChanged();
      yield* wake("tidewater-expired");
      const [, expired] = yield* carryRows;
      assert.strictEqual(expired?.reason, "cold_large");
      assert.strictEqual(expired?.sent, "fresh");
      assert.isNull(expired?.delta);
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: false } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    ["warm first block", 31_000, 5_500, 38_000],
    ["cold first block", 16_000, 20_500, 31_000],
  ] as const)(
    "cold admission measures past the first request: %s",
    ([_start, read, written, peerRead]) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        const [first] = yield* carryRows;
        const counters = JSON.stringify({ read, written, input: 100 });
        const peer = JSON.stringify({ read: peerRead, written: 0, input: 100 });
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 40_000, cache_part = 'part',
        cache_measurement = ${counters} WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status,
        event_ids, cache_part, cache_measurement)
        VALUES (${orgId}, ${agentId}, 'other-chat-request', ${selection.model}, 0,
          'completed', '[]', 'part', ${peer})`;
        yield* TestClock.adjust(WARM_SESSION_MS + 1);
        yield* wake("tidewater-after-gap");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect("a moved dev clock with a short real gap is aged on each clock, not across them", () =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const advance = (minutes: number) =>
        TestClock.adjust(minutes * 60_000).pipe(Effect.provideService(Clock.Clock, clock));
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(stateDir, { recursive: true });
      const offset = 36 * 60 * 60_000;
      yield* fs.writeFileString(
        (yield* Path.Path).join(stateDir, DevClock.DEV_CLOCK_FILE),
        JSON.stringify({ offsetMs: offset }),
      );
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        const runner = yield* WakeupRunner.WakeupRunner;
        assert.strictEqual(yield* Clock.currentTimeMillis, offset);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const wakeAt = Effect.fn("test.wakeAt")(function* (id: string) {
          yield* queue.enqueue(yield* ownerSays(id, "direct"));
          const fiber = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds").pipe(Effect.provideService(Clock.Clock, clock));
          yield* Fiber.join(fiber);
        });
        yield* wakeAt("tidewater-first");
        const [first] = yield* carryRows;
        assert.isBelow(first!.lastRequestAt!, offset, "the provider completed on T3's real clock");
        yield* advance(5);
        yield* wakeAt("tidewater-next");
        const [, next] = yield* carryRows;
        assert.isNull(next?.reason);
        assert.strictEqual(next?.sent, "fresh", "the switch is off");
        assert.strictEqual(next?.ageClock, 2);
        assert.strictEqual(next?.gapMs, next?.companyGapMs);
        assert.isAtLeast(next!.gapMs!, 5 * 60_000);
        assert.isAtMost(next!.gapMs!, 6 * 60_000);
        assert.deepStrictEqual(
          yield* sql`SELECT last_request_avalon_at - last_request_at AS offset
            FROM avalon_wakeups WHERE wakeup_id = ${first!.wakeupId}`,
          [{ offset }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            { settings: { avalonSessionCarry: false } },
            Layer.mergeAll(
              carryServices(),
              DevClock.realClockFor(ThreadLaunch.ThreadLaunchService),
              DevClock.realClockFor(ThreadManagement.ThreadManagementService),
            ).pipe(Layer.provideMerge(DevClock.layer)),
          ),
        ),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.effect(
            ServerConfig.ServerConfig,
            Effect.map(ServerConfig.ServerConfig, (base) => ({
              ...base,
              devUrl: new URL("http://127.0.0.1:5733"),
            })),
          ).pipe(
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-carry-clock-" })),
          ),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_DEV_CLOCK: "true" })),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("a long turn is aged from its last request, not its start", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* TestClock.setTime(50 * 60_000);
      yield* wake("tidewater-first");
      const [providerTurn] = (yield* carryProjection).providerTurns;
      yield* TestClock.adjust("6 minutes");
      yield* wake("tidewater-next");
      const [first, next] = yield* carryRows;
      assert.isNull(next?.reason);
      assert.strictEqual(first?.lastRequestAt, DateTime.toEpochMillis(providerTurn!.completedAt!));
    }).pipe(
      Effect.provide(
        harnessWith(
          { settings: { avalonSessionCarry: false } },
          Layer.merge(
            carryServices(),
            Layer.effect(
              ThreadManagement.ThreadManagementService,
              Effect.map(ThreadManagement.ThreadManagementService, (service) =>
                ThreadManagement.ThreadManagementService.of({
                  ...service,
                  getThreadRecords: (threadId, fields, filter) =>
                    service.getThreadRecords(threadId, fields, filter).pipe(
                      Effect.map((records) => {
                        const { providerTurns } = records as typeof records & {
                          readonly providerTurns?: ReadonlyArray<OrchestrationV2ProviderTurn>;
                        };
                        return providerTurns === undefined
                          ? records
                          : {
                              ...records,
                              providerTurns: providerTurns.map((turn) =>
                                turn.ordinal === 1
                                  ? { ...turn, startedAt: DateTime.makeUnsafe(0) }
                                  : turn,
                              ),
                            };
                      }),
                    ),
                }),
              ),
            ),
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect(
    "clearing a direct chat or deleting a seen message starts fresh without old words or saved summary",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        yield* wake("tidewater-first");
        yield* sql`UPDATE avalon_messages SET body = 'SECRET-PRE-CLEAR-991' WHERE message_id = 'tidewater-first'`;
        // An ordinary follow-up carries warm on the same provider session.
        yield* wake("tidewater-warm");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);

        // Deleting a message that arrived AFTER the saved place does not throw the warm session away.
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('after-saved', ${orgId}, 'direct',
            (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = 'direct'),
            'human', 'owner', 'direct-owner', 'owner', 'text', 'Never seen by agent', '[]', 'posted',
            '2026-11-08T00:01:00.000Z')`;
        yield* sql`UPDATE avalon_messages SET status = 'deleted', body = '',
          deleted_at = '2026-11-08T00:01:01.000Z' WHERE message_id = 'after-saved'`;
        yield* wake("tidewater-after-unseen-delete");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1]);

        // Clearing the chat without a saved summary forces a fresh session.
        yield* repo.clearChat({
          orgId,
          chatId: AvalonChatId.make("direct"),
          clearedAt: DateTime.formatIso(DateTime.makeUnsafe(900)) as never,
          clearedAtMs: 900,
        });
        yield* wake("tidewater-post-clear-no-summary");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2]);
        const postClearNoSummary = carriedSend(yield* carryProjection);
        assert.isTrue(postClearNoSummary.run.freshContext);
        assert.notInclude(postClearNoSummary.text ?? "", "SECRET-PRE-CLEAR-991");

        // Clearing the chat WITH a saved summary forces a fresh session and drops the summary.
        yield* sql`UPDATE avalon_session_seen SET summary = 'SECRET-SUMMARY-CLEAR-991', summary_at = 1`;
        yield* repo.clearChat({
          orgId,
          chatId: AvalonChatId.make("direct"),
          clearedAt: DateTime.formatIso(DateTime.makeUnsafe(1000)) as never,
          clearedAtMs: 1000,
        });
        yield* wake("tidewater-post-clear");
        const postClear = (yield* carryRows).at(-1);
        assert.include(postClear, { sent: "fresh", reason: "chat" });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2, 3]);
        const postClearSend = carriedSend(yield* carryProjection);
        assert.isTrue(postClearSend.run.freshContext);
        assert.notInclude(postClearSend.text ?? "", "SECRET-PRE-CLEAR-991");
        assert.notInclude(postClearSend.text ?? "", "SECRET-SUMMARY-CLEAR-991");

        // An ordinary next message after clear carries warm on the new session.
        yield* wake("tidewater-post-clear-warm");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2, 3, 3]);

        // Editing a seen message WITHOUT a saved summary keeps warm carry in owner direct chat.
        yield* sql`UPDATE avalon_messages SET body = 'Edited direct note',
          edited_at = '2026-11-08T00:02:00.000Z' WHERE message_id = 'tidewater-post-clear'`;
        yield* wake("tidewater-after-edit-no-summary");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2, 3, 3, 3]);

        // An internal system notice edit does not drop a saved summary.
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES ('sys-notice', ${orgId}, 'direct',
            (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = 'direct'),
            'system', 'member', 'system', 'Working on it', '[]', 'posted',
            '2026-11-08T00:02:10.000Z')`;
        yield* wake("tidewater-before-sys-edit");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        yield* sql`UPDATE avalon_session_seen SET summary = 'KEPT-SUMMARY-SYS-EDIT-990', summary_at = 2`;
        yield* sql`UPDATE avalon_messages SET body = 'Done',
          edited_at = '2026-11-08T00:02:20.000Z' WHERE message_id = 'sys-notice'`;
        yield* wake("tidewater-after-sys-edit");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "summary" });
        assert.include(carriedSend(yield* carryProjection).text ?? "", "KEPT-SUMMARY-SYS-EDIT-990");

        // Editing a seen human message WITH a saved summary starts fresh without the stale summary.
        yield* sql`UPDATE avalon_session_seen SET summary = 'SECRET-SUMMARY-EDIT-992', summary_at = 3`;
        yield* sql`UPDATE avalon_messages SET body = 'Edited direct note again',
          edited_at = '2026-11-08T00:03:00.000Z' WHERE message_id = 'tidewater-after-sys-edit'`;
        yield* wake("tidewater-after-edit-with-summary");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });
        const afterEditSend = carriedSend(yield* carryProjection);
        assert.isTrue(afterEditSend.run.freshContext);
        assert.notInclude(afterEditSend.text ?? "", "SECRET-SUMMARY-EDIT-992");

        // Deleting a seen message without a saved summary starts fresh.
        yield* wake("tidewater-before-delete");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        const sessionBeforeDelete = (yield* sessions()).at(-1)!;
        yield* sql`UPDATE avalon_messages SET status = 'deleted', body = '',
          deleted_at = '2026-11-08T00:04:00.000Z' WHERE message_id = 'tidewater-after-edit-with-summary'`;
        yield* wake("tidewater-after-delete-no-summary");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });
        assert.strictEqual((yield* sessions()).at(-1), sessionBeforeDelete + 1);
        assert.isTrue(carriedSend(yield* carryProjection).run.freshContext);

        // Deleting a seen message WITH a saved summary starts fresh and omits the stale summary.
        yield* wake("tidewater-before-delete-summary");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        yield* sql`UPDATE avalon_session_seen SET summary = 'SECRET-SUMMARY-DELETE-993', summary_at = 4`;
        yield* sql`UPDATE avalon_messages SET status = 'deleted', body = '',
          deleted_at = '2026-11-08T00:05:00.000Z' WHERE message_id = 'tidewater-after-delete-no-summary'`;
        yield* wake("tidewater-after-delete-with-summary");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });
        const afterDeleteSend = carriedSend(yield* carryProjection);
        assert.isTrue(afterDeleteSend.run.freshContext);
        assert.notInclude(afterDeleteSend.text ?? "", "SECRET-SUMMARY-DELETE-993");
      }).pipe(
        Effect.provide(
          AvalonChatRepository.layer.pipe(
            Layer.provideMerge(
              carryHarness({
                recentChat: true,
                beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
              }),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect(
    "deleting an unsteered message created by the prior turn's end starts fresh, while one sent after keeps warm carry",
    () => {
      const fileDb = AvalonPersistence.layer.pipe(
        Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
      );
      let injectOnTurn2: Effect.Effect<void> = Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        const insertDirect = (id: string, body: string, atMs: number) =>
          sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${id}, ${orgId}, 'direct',
              (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = 'direct'),
              'human', 'owner', 'direct-owner', 'owner', 'text', ${body}, '[]', 'posted',
              ${DateTime.formatIso(DateTime.makeUnsafe(atMs))})`;
        const deleteDirect = (id: string, atMs: number) =>
          sql`UPDATE avalon_messages SET status = 'deleted', body = '',
            deleted_at = ${DateTime.formatIso(DateTime.makeUnsafe(atMs))} WHERE message_id = ${id}`;

        yield* wake("turn-1");

        // An unsteered message arrives during turn-2 (after readCursor, before ended_at) without
        // becoming a steer event, then is deleted before turn-3.
        injectOnTurn2 = Effect.gen(function* () {
          const atMs = yield* Clock.currentTimeMillis;
          yield* insertDirect("unsteered-during-turn", "AFTER-CURSOR-SECRET", atMs);
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
        yield* wake("turn-2");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        injectOnTurn2 = Effect.void;
        yield* deleteDirect("unsteered-during-turn", (yield* Clock.currentTimeMillis) + 5);
        yield* wake("turn-3");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });

        // Same-millisecond boundary: created at the exact ended_at of turn-3 -> treated as seen.
        const [turn3End] = yield* sql<{ endedAt: number }>`
          SELECT ended_at AS "endedAt" FROM avalon_wakeups WHERE wakeup_id = ${(yield* carryRows).at(-1)!.wakeupId}`;
        yield* insertDirect("same-ms", "SAME-MS-SECRET", turn3End!.endedAt);
        yield* deleteDirect("same-ms", turn3End!.endedAt + 5);
        yield* wake("turn-4");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });

        // Strictly after ended_at (+1 ms): never seen by turn-4 -> carries warm.
        const [turn4End] = yield* sql<{ endedAt: number }>`
          SELECT ended_at AS "endedAt" FROM avalon_wakeups WHERE wakeup_id = ${(yield* carryRows).at(-1)!.wakeupId}`;
        yield* insertDirect("after-end", "AFTER-END-MSG", turn4End!.endedAt + 1);
        yield* deleteDirect("after-end", turn4End!.endedAt + 2);
        yield* wake("turn-5");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });

        // Clock moved back (ended_at < started_at): conservative -> starts fresh.
        const [turn5] = yield* sql<{
          wakeupId: AvalonWakeupId;
          startedAt: number;
          endedAt: number;
        }>`
          SELECT wakeup_id AS "wakeupId", started_at AS "startedAt", ended_at AS "endedAt"
          FROM avalon_wakeups WHERE wakeup_id = ${(yield* carryRows).at(-1)!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET ended_at = ${turn5!.startedAt - 1}
          WHERE wakeup_id = ${turn5!.wakeupId}`;
        yield* insertDirect("clock-back", "CLOCK-BACK-MSG", turn5!.endedAt + 50);
        yield* deleteDirect("clock-back", turn5!.endedAt + 51);
        yield* wake("turn-6");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });

        // Missing ended_at (crash): conservative -> starts fresh.
        const [turn6] = yield* sql<{ wakeupId: AvalonWakeupId; endedAt: number }>`
          SELECT wakeup_id AS "wakeupId", ended_at AS "endedAt"
          FROM avalon_wakeups WHERE wakeup_id = ${(yield* carryRows).at(-1)!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET ended_at = NULL WHERE wakeup_id = ${turn6!.wakeupId}`;
        yield* insertDirect("no-end-time", "NO-END-MSG", turn6!.endedAt + 50);
        yield* deleteDirect("no-end-time", turn6!.endedAt + 51);
        yield* wake("turn-7");
        assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "chat" });
      }).pipe(
        Effect.provide(
          carryHarness({
            database: fileDb,
            recentChat: true,
            beforeTurn: ({ threadId }) =>
              injectOnTurn2.pipe(Effect.andThen(readCarryHook(threadId).pipe(Effect.asVoid))),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );
});
