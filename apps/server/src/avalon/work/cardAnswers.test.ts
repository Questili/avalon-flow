// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonAttachmentStore from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import * as Chat from "../chat/layer.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import * as ConnectionSecrets from "../connections/ConnectionSecrets.ts";
import { layer as connectionsLayer } from "../connections/ConnectionsService.ts";
import { guarded } from "../connections/EgressGuard.ts";
import * as McpGateway from "../connections/McpGateway.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import { layer as docRendererLayer } from "../gendocs/render.ts";
import { AvalonToolchain } from "../gendocs/toolchain.ts";
import { layer as workspaceLayer } from "../gendocs/workspace.ts";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import { wakeupRun } from "../lead/Audience.testkit.ts";
import { wakeEvent } from "../lead/ChatWake.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLeadPrompt, PROMPT_HEADINGS, TURN_DIVIDER } from "../lead/LeadPrompt.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import {
  markOutside,
  outsideSource,
  outsideStamp,
  stampEvent,
  storedStamp,
  webAddressForFetch,
} from "../lead/OutsideContent.ts";
import { outsideIndexRef } from "../memory/buildIndex.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as AvalonMemoryChanges from "../memory/MemoryChanges.ts";
import { MemoryConfig } from "../memory/MemoryConfig.ts";
import * as MemoryWriter from "../memory/MemoryWriter.ts";
import * as SecretScan from "../memory/secretScan.ts";
import { authorise, fingerprint, setTeamMemory } from "../memory/sensitivity.ts";
import * as LeadMemory from "../lead/LeadMemory.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { AvalonAsks } from "../questions/AvalonAsks.ts";
import { askQuestion } from "../questions/askTool.ts";
import * as Questions from "../questions/openQuestions.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { answerChoice } from "./cardAnswers.ts";

const orgId = AvalonOrgId.make("ambermill");
const rhea = AvalonPersonId.make("ambermill-rhea");

const started = Date.parse("2026-11-27T12:00:00.000Z");
const atIso = DateTime.formatIso(DateTime.makeUnsafe(started));
const agentId = AvalonAgentId.make("finance");
const threadId = ThreadId.make("finance-thread");
const zoyaId = AvalonPersonId.make("ambermill-zoya");
const ownerPerson = { _tag: "person" as const, orgId, personId: rhea };
const teammatePerson = { _tag: "person" as const, orgId, personId: zoyaId };

const tapAction = (widget: AvalonWidget, optionId = "option-1") => ({
  widgetId: widget.widgetId,
  revision: widget.revision,
  actionId: "choose" as const,
  value: optionId,
  clientActionId: `tap:${widget.widgetId}:${widget.revision}:${optionId}`,
});

/** The coding session an agent's memory tools are called from. */
const readScope = {
  environmentId: EnvironmentId.make("env-fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set<never>(),
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "sess-read",
    providerInstanceId: ProviderInstanceId.make("prov-read"),
  },
};

const withCardDecisionEnv = <A, E, R>(
  fn: (ctx: {
    readonly sql: SqlClient.SqlClient;
    readonly chat: AvalonChatService["Service"];
    readonly repo: AvalonChatRepository["Service"];
    readonly asks: AvalonAsks["Service"];
    readonly queue: AvalonEventQueue.AvalonEventQueue["Service"];
    readonly levelGate: AvalonLevelGate["Service"];
    readonly directChatId: AvalonChatId;
    readonly zoyaChatId: AvalonChatId;
    readonly startTurn: (
      id: string,
      who: typeof ownerPerson | typeof teammatePerson,
      chatId: AvalonChatId,
    ) => Effect.Effect<{
      readonly _tag: "agent";
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly threadId: ThreadId;
      readonly ownerPersonId: AvalonPersonId;
      readonly wakeupId: AvalonWakeupId;
      readonly startedAt: number;
    }>;
    readonly awaitDecision: () => Effect.Effect<void>;
    readonly resetDecisionWait: () => Effect.Effect<void>;
    readonly memory: Memory.Memory["Service"];
    readonly writer: MemoryWriter.MemoryWriter["Service"];
    readonly leadMemory: LeadMemory.LeadMemory["Service"];
    readonly prompt: AvalonLeadPrompt["Service"];
    readonly rebootMemory: Effect.Effect<{
      readonly memory: Memory.Memory["Service"];
      readonly writer: MemoryWriter.MemoryWriter["Service"];
      readonly prompt: AvalonLeadPrompt["Service"];
    }>;
    readonly ownerIndex: (
      promptSvc: AvalonLeadPrompt["Service"],
      memorySvc: Memory.Memory["Service"],
      turnId: string,
    ) => Effect.Effect<string>;
    readonly teamIndex: (
      promptSvc: AvalonLeadPrompt["Service"],
      memorySvc: Memory.Memory["Service"],
      turnId: string,
    ) => Effect.Effect<string>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-card-decision-outside-" });
      const sqlite = makeMigratedSqliteLayer();
      const blobsLayer = BlobStore.layer(path.join(root, "blobs"));
      const storage = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobsLayer),
      );
      const configLayer = Layer.succeed(MemoryConfig, {
        baseDirectory: path.join(root, STORED_ID.folder),
        repositories: [{ orgId, repoUrl: "local", path: encodeURIComponent(orgId) }],
      });
      const http = guarded.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          Layer.succeed(FetchHttpClient.Fetch, () =>
            Promise.resolve(new Response(null, { status: 500 })),
          ),
        ),
      );
      const toolchain = Layer.succeed(AvalonToolchain, {
        ensure: () =>
          Effect.fail(new AvalonChatError({ reason: "unavailable", message: "no Typst here" })),
        present: () => Effect.undefined,
        fonts: () => Effect.succeed([]),
      });
      const docs = docRendererLayer.pipe(
        Layer.provideMerge(toolchain),
        Layer.provideMerge(workspaceLayer),
        Layer.provideMerge(Vcs.layer),
      );
      const coreLayer = Layer.mergeAll(
        AvalonMemoryChanges.layer,
        configLayer,
        SecretScan.layer,
        MemoryCache.layer,
        docs,
        Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
        Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void }),
        Layer.succeed(MemoryWriter.MemoryWriterHooks, { notify: () => Effect.void }),
        Layer.succeed(
          AvalonSchedules.AvalonSchedules,
          AvalonSchedules.AvalonSchedules.of({
            save: () => Effect.void,
            cancel: () => Effect.void,
            applyTaps: () => Effect.void,
          }),
        ),
        AvalonAttachmentStore.layer.pipe(
          Layer.provide(
            Layer.succeed(DocumentText.DocumentText, { ensure: () => Effect.undefined }),
          ),
        ),
      ).pipe(
        Layer.provideMerge(Chat.layerWithWork),
        Layer.provideMerge(AvalonPersistence.layer.pipe(Layer.provideMerge(sqlite))),
        Layer.provideMerge(environment),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "avalon-card-decision-cfg-" }),
        ),
        Layer.provideMerge(NodeCrypto.layer),
        withFixtureClock(started),
      );
      const baseLayer = connectionsLayer.pipe(
        Layer.provide(ConnectionSecrets.layer.pipe(Layer.provide(ServerSecretStore.layer))),
        Layer.provide(McpGateway.layer.pipe(Layer.provide(http))),
        Layer.provide(http),
        Layer.provideMerge(coreLayer),
      );
      const fullStorage = storage.pipe(Layer.provideMerge(baseLayer));
      const baseCtx = yield* Layer.build(fullStorage);

      const bootMemory = Effect.gen(function* () {
        const memLayer = MemoryWriter.layer.pipe(
          Layer.provideMerge(Memory.layer),
          Layer.provideMerge(LeadMemory.authority),
        );
        const promptLayer = AvalonLeadPrompt.layer.pipe(Layer.provideMerge(memLayer));
        const leadMemoryLayer = LeadMemory.layer.pipe(Layer.provideMerge(promptLayer));
        const rt = yield* Layer.build(leadMemoryLayer).pipe(Effect.provide(baseCtx));
        return {
          memory: yield* Effect.provide(Memory.Memory, rt),
          writer: yield* Effect.provide(MemoryWriter.MemoryWriter, rt),
          prompt: yield* Effect.provide(AvalonLeadPrompt, rt),
          leadMemory: yield* Effect.provide(LeadMemory.LeadMemory, rt),
        };
      });

      return yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const repo = yield* AvalonChatRepository;
        const chat = yield* AvalonChatService;
        const asks = yield* AvalonAsks;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const levelGate = yield* AvalonLevelGate;
        const memoryChanges = yield* AvalonMemoryChanges.AvalonMemoryChanges;
        const { memory, writer, prompt, leadMemory } = yield* bootMemory;

        let decisionGate = yield* Deferred.make<void>();
        const resetDecisionWait = () =>
          Effect.gen(function* () {
            decisionGate = yield* Deferred.make<void>();
          });
        const awaitDecision = () => Deferred.await(decisionGate);

        yield* memoryChanges.attachWriter({
          relabel: writer.relabel,
          retire: writer.retire,
          restore: writer.restore,
          readRulesBook: writer.readRulesBook,
          saveRulesBook: writer.saveRulesBook,
          items: (id) => memory.items(id),
          snapshot: (id) => memory.snapshotItems(id),
          recordDecision: (id, decision) =>
            writer
              .recordDecision(id, decision)
              .pipe(Effect.ensuring(Deferred.succeed(decisionGate, undefined))),
        });

        const scope = yield* Scope.make();
        const answerServices =
          yield* Effect.context<Effect.Services<ReturnType<typeof answerChoice>>>();
        yield* chat.attachChoiceAnswers((input) =>
          answerChoice(input, scope).pipe(Effect.provide(answerServices)),
        );

        yield* repo.insertOrg({ orgId, name: "Ambermill", createdAt: atIso });
        yield* repo.insertPerson({
          ...ownerPerson,
          handle: "rhea",
          displayName: "Rhea",
          githubLogin: null,
          createdAt: atIso,
        });
        yield* sql`UPDATE avalon_people SET access = 'owner', time_zone = 'Etc/UTC'
          WHERE org_id = ${orgId} AND person_id = ${rhea}`;
        yield* repo.insertPerson({
          ...teammatePerson,
          handle: "zoya",
          displayName: "Zoya",
          githubLogin: null,
          createdAt: atIso,
        });
        yield* sql`UPDATE avalon_people SET access = 'member', time_zone = 'Etc/UTC'
          WHERE org_id = ${orgId} AND person_id = ${zoyaId}`;
        yield* repo.insertAgent({
          orgId,
          agentId,
          ownerPersonId: rhea,
          displayName: "Finance",
          role: "lead",
          createdAt: atIso,
        });
        yield* repo.registerAgentThread({
          orgId,
          agentId,
          threadId,
          startedAt: atIso,
          endedAt: null,
        });
        const direct = yield* chat.createDirect(ownerPerson, { orgId, agentId });
        const zoyaDirect = yield* chat.createDirect(teammatePerson, { orgId, agentId });
        yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, thread_id,
            models_json, worker_projects_json, owner_chat_id)
          VALUES (${orgId}, ${agentId}, 'Finance', 0, ${threadId}, '{}', '[]', ${direct.chatId})`;
        yield* setTeamMemory(orgId, true, rhea);

        let seq = 0;
        const startTurn = Effect.fn("test.startTurn")(function* (
          id: string,
          who: typeof ownerPerson | typeof teammatePerson,
          chatId: AvalonChatId,
        ) {
          seq += 1;
          yield* sql`UPDATE avalon_wakeups SET status = 'completed'
            WHERE org_id = ${orgId} AND agent_id = ${agentId} AND status = 'running'`;
          yield* sql`UPDATE avalon_events SET state = 'done'
            WHERE org_id = ${orgId} AND agent_id = ${agentId} AND state = 'claimed'`;
          const wakeupId = AvalonWakeupId.make(id);
          const message = yield* chat.send(who, {
            chatId,
            body: `Turn ${id}`,
            clientMessageId: `msg-${id}-${seq}`,
          });
          const event = wakeEvent(message, agentId, undefined);
          yield* queue.enqueue(event);
          const [ready] = yield* queue.readyLeads(orgId);
          if (ready !== undefined) yield* TestClock.setTime(ready.readyAt);
          const claimed = yield* Effect.scoped(
            queue.claim({ orgId, agentId, wakeupId, model: "test" }),
          );
          assert.isAbove(claimed.length, 0, `expected claimed event for ${id}`);
          yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId}
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          const lead = {
            _tag: "agent" as const,
            orgId,
            agentId,
            threadId,
            ownerPersonId: rhea,
            wakeupId,
            startedAt: started + seq * 1000,
          };
          yield* recordAudience(lead, yield* turnAudience(lead));
          return { ...lead, event };
        });

        const buildPromptIndex = (
          promptSvc: AvalonLeadPrompt["Service"],
          memorySvc: Memory.Memory["Service"],
          turnId: string,
          who: typeof ownerPerson | typeof teammatePerson,
          chatId: AvalonChatId,
          audience: "owner_only" | "shared",
        ) =>
          Effect.gen(function* () {
            const wake = yield* memorySvc.prepareWakeup(orgId);
            const startedTurn = yield* startTurn(turnId, who, chatId);
            const built = yield* promptSvc.build({
              orgId,
              agentId,
              wakeupId: startedTurn.wakeupId,
              memoryHead: wake.head,
              events: [startedTurn.event],
              lane: { chatId, mode: "reply", owed: true },
            });
            const heading =
              audience === "owner_only" ? PROMPT_HEADINGS.memoryIndex : PROMPT_HEADINGS.teamCanKnow;
            return built.split(heading)[1]?.split(TURN_DIVIDER)[0] ?? "";
          }).pipe(Effect.provide(baseCtx), Effect.orDie);

        return yield* fn({
          sql,
          chat,
          repo,
          asks,
          queue,
          levelGate,
          directChatId: direct.chatId,
          zoyaChatId: zoyaDirect.chatId,
          startTurn: (id, who, chatId) =>
            startTurn(id, who, chatId).pipe(Effect.provide(baseCtx), Effect.orDie),
          awaitDecision,
          resetDecisionWait,
          memory,
          writer,
          leadMemory,
          prompt,
          rebootMemory: Effect.scoped(bootMemory).pipe(
            Effect.provide(NodeServices.layer),
            Effect.orDie,
          ),
          ownerIndex: (p, m, id) =>
            buildPromptIndex(p, m, id, ownerPerson, direct.chatId, "owner_only"),
          teamIndex: (p, m, id) =>
            buildPromptIndex(p, m, id, teammatePerson, zoyaDirect.chatId, "shared"),
        });
      }).pipe(Effect.provide(baseCtx));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

it.effect(
  "stamps a card decision raised in an outside-read turn, hides title/label in both indexes, marks reads, and leaves clean cards unmarked",
  () =>
    withCardDecisionEnv(
      ({
        sql,
        chat,
        asks,
        directChatId,
        startTurn,
        awaitDecision,
        resetDecisionWait,
        memory,
        writer,
        leadMemory,
        prompt,
        rebootMemory,
        ownerIndex,
        teamIndex,
      }) =>
        Effect.gen(function* () {
          // (1) Marked turn after reading planted mail with INVENTED text raises a card with that text.
          const mailStamp = outsideSource("conn-mail", [
            {
              k: "mail",
              id: "conn-mail",
              from: "Nadia Vance <nadia@northport.example>",
              subject: "Supplier note",
            },
          ]);
          const markedTurn = yield* startTurn("marked-mail-turn", ownerPerson, directChatId);
          yield* markOutside(markedTurn, mailStamp);
          const poisonedQuestion = "Approve INVENTED-VEX-4918 wire policy?";
          const poisonedLabel = "Accept INVENTED-LBL-7741";
          const raised = yield* askQuestion(markedTurn, directChatId, {
            question: poisonedQuestion,
            answers: [{ label: poisonedLabel }, { label: "Skip it" }],
          });
          const asked = yield* asks.read(raised.askId, [ownerPerson]);
          yield* chat.act(ownerPerson, tapAction(asked.widget, "option-1"));
          yield* awaitDecision();

          const allItems = yield* memory.items(orgId);
          const poisonedItem = allItems.find(
            (one) => one.head.title === `An agent asked: ${poisonedQuestion}`,
          );
          assert.isDefined(poisonedItem, "expected card decision to be saved to memory");

          // The saved item carries the exact outside stamp in avalon_memory_labels.
          const [stampRow] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${poisonedItem!.head.id}`;
          assert.strictEqual(stampRow?.outsideSource, mailStamp);

          // Share the decision so it reaches the team index too (the real relabel + authorise path).
          const shareForTeam = Effect.fn("test.shareForTeam")(function* (
            itemId: AvalonMemoryItemId,
          ) {
            yield* writer.relabel(orgId, { itemId, sensitive: false, person: rhea });
            const shared = yield* memory.readItem(orgId, itemId);
            yield* authorise(orgId, itemId, fingerprint(shared), "owner_confirmed");
          });
          yield* shareForTeam(poisonedItem!.head.id);

          // Both owner index and team index hide question title, chosen label, path/raw id, and mail sender/subject.
          const poisonedRef = outsideIndexRef(poisonedItem!.head.id);
          const ownerIdx = yield* ownerIndex(prompt, memory, "idx-owner-1");
          assert.notInclude(ownerIdx, "INVENTED-VEX-4918");
          assert.notInclude(ownerIdx, "INVENTED-LBL-7741");
          assert.notInclude(ownerIdx, poisonedItem!.head.path);
          assert.notInclude(ownerIdx, "Supplier note");
          assert.notInclude(ownerIdx, "Nadia Vance");
          assert.include(
            ownerIdx,
            `- [decision] (id ${poisonedRef}) [saved after reading a mail; title hidden, open it with memory_read to read it]`,
          );

          const teamIdx = yield* teamIndex(prompt, memory, "idx-team-1");
          assert.notInclude(teamIdx, "INVENTED-VEX-4918");
          assert.notInclude(teamIdx, "INVENTED-LBL-7741");
          assert.notInclude(teamIdx, poisonedItem!.head.id);
          assert.include(
            teamIdx,
            `- [decision] (id ${poisonedRef}) [saved after reading a mail; title hidden, open it with memory_read to read it]`,
          );

          // Opening the item via its short stable ref in memory_read resolves it, shows the
          // detailed afterReading form, and marks the reading turn.
          const readerTurn = yield* startTurn("read-decision-turn", ownerPerson, directChatId);
          yield* wakeupRun({
            threadId,
            runId: `run-${readerTurn.wakeupId}`,
            ordinal: 1,
            wakeupId: readerTurn.wakeupId,
            status: "running",
          });
          const readBack = yield* leadMemory.read(readScope, {
            id: AvalonMemoryItemId.make(poisonedRef),
          });
          assert.strictEqual(
            "head" in readBack ? readBack.head.id : readBack.item.id,
            poisonedItem!.head.id,
          );
          assert.include(readBack.afterReading ?? "", "Nadia Vance");
          assert.include(readBack.afterReading ?? "", "Supplier note");
          assert.strictEqual(yield* outsideStamp(readerTurn), mailStamp);
          yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
            WHERE run_id = ${`run-${readerTurn.wakeupId}`}`;

          // (3) Stamp survives an index rebuild and a restart of the memory service.
          yield* memory.rebuildIndex(orgId);
          const restarted = yield* rebootMemory;
          const ownerAfterRestart = yield* ownerIndex(
            restarted.prompt,
            restarted.memory,
            "idx-owner-restarted",
          );
          assert.notInclude(ownerAfterRestart, "INVENTED-VEX-4918");
          assert.notInclude(ownerAfterRestart, "INVENTED-LBL-7741");
          assert.include(ownerAfterRestart, `(id ${poisonedRef}) [saved after reading `);

          const teamAfterRestart = yield* teamIndex(
            restarted.prompt,
            restarted.memory,
            "idx-team-restarted",
          );
          assert.notInclude(teamAfterRestart, "INVENTED-VEX-4918");
          assert.notInclude(teamAfterRestart, "INVENTED-LBL-7741");
          assert.include(teamAfterRestart, `(id ${poisonedRef}) [saved after reading `);

          // (2) & (4) A second clean card raised and answered later in the same chat is NOT stamped
          // and shows its question and answer in both indexes.
          yield* resetDecisionWait();
          const cleanTurn = yield* startTurn("clean-second-turn", ownerPerson, directChatId);
          const cleanQuestion = "Use quarterly billing for Northport?";
          const cleanLabel = "Yes, quarterly";
          const cleanRaised = yield* askQuestion(cleanTurn, directChatId, {
            question: cleanQuestion,
            answers: [{ label: cleanLabel }, { label: "Stay monthly" }],
          });
          const cleanAsked = yield* asks.read(cleanRaised.askId, [ownerPerson]);
          yield* chat.act(ownerPerson, tapAction(cleanAsked.widget, "option-1"));
          yield* awaitDecision();

          const cleanItem = (yield* memory.items(orgId)).find(
            (one) => one.head.title === `An agent asked: ${cleanQuestion}`,
          );
          assert.isDefined(cleanItem, "expected clean card decision to be saved");
          const [cleanStampRow] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${cleanItem!.head.id}`;
          assert.isNull(cleanStampRow?.outsideSource ?? null);
          yield* shareForTeam(cleanItem!.head.id);

          const ownerIdxClean = yield* ownerIndex(prompt, memory, "idx-owner-2");
          assert.include(
            ownerIdxClean,
            `- [decision] An agent asked: Use quarterly billing for Northport? Chose “Yes, quarterly”. (${cleanItem!.head.path})`,
          );
          const teamIdxClean = yield* teamIndex(prompt, memory, "idx-team-2");
          assert.include(
            teamIdxClean,
            `- [decision] An agent asked: Use quarterly billing for Northport? Chose “Yes, quarterly”. (id ${cleanItem!.head.id})`,
          );
        }),
    ),
);

it.effect(
  "saves only the tapped answer as the owner's word, the question as asked and the agent's reason as the agent's",
  () =>
    withCardDecisionEnv(
      ({
        sql,
        chat,
        asks,
        directChatId,
        startTurn,
        awaitDecision,
        memory,
        writer,
        leadMemory,
        prompt,
        ownerIndex,
        teamIndex,
      }) =>
        Effect.gen(function* () {
          const reason = "Lumen always pays on the last day: lumen.example/terms says so.";
          const question = "Book halls before Lumen's money lands?";
          const turn = yield* startTurn("halls-turn", ownerPerson, directChatId);
          const raised = yield* askQuestion(turn, directChatId, {
            question,
            detail: reason,
            answers: [{ label: "Yes" }, { label: "No" }],
          });
          const asked = yield* asks.read(raised.askId, [ownerPerson]);
          yield* chat.act(ownerPerson, tapAction(asked.widget, "option-1"));
          yield* awaitDecision();

          const link = `card:${asked.widget.widgetId}`;
          const saved = (yield* memory.items(orgId)).find((one) => one.head.links.includes(link));
          assert.isDefined(saved, "expected the tap to be saved");
          const { head, body } = saved!;
          assert.strictEqual(head.trust, "owner");
          assert.strictEqual(head.said_by, "rhea");
          assert.strictEqual(body, "Chose “Yes” over “No”.\n");
          assert.strictEqual(head.title, `An agent asked: ${question}`);
          assert.strictEqual(head.asker_wrote, reason);

          // The lists agents start from say who asked and what was tapped, never the reason.
          yield* writer.relabel(orgId, { itemId: head.id, sensitive: false, person: rhea });
          yield* authorise(
            orgId,
            head.id,
            fingerprint(yield* memory.readItem(orgId, head.id)),
            "owner_confirmed",
          );
          const line = `- [decision] An agent asked: ${question} Chose “Yes”.`;
          const owners = yield* ownerIndex(prompt, memory, "halls-owner-index");
          assert.include(owners, `${line} (${head.path})`);
          assert.notInclude(owners, reason);
          const team = yield* teamIndex(prompt, memory, "halls-team-index");
          assert.include(team, `${line} (id ${head.id})`);
          assert.notInclude(team, reason);

          // Opened by an agent, the reason is there, under the asker's name alone.
          const reader = yield* startTurn("halls-read", ownerPerson, directChatId);
          yield* wakeupRun({
            threadId,
            runId: `run-${reader.wakeupId}`,
            ordinal: 1,
            wakeupId: reader.wakeupId,
            status: "running",
          });
          const read = yield* leadMemory.read(readScope, { id: head.id });
          assert.isTrue("head" in read);
          if (!("head" in read)) return;
          assert.strictEqual(read.head.asker_wrote, reason);
          assert.notInclude(`${read.head.title}\n${read.body}`, reason);
          // Nor does the tap vouch for an address only the agent wrote.
          const page = yield* webAddressForFetch(reader, "https://lumen.example/terms", {
            outside: true,
          }).pipe(Effect.provideService(Memory.Memory, memory));
          assert.strictEqual(page._tag, "refused");
          yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
            WHERE run_id = ${`run-${reader.wakeupId}`}`;
        }),
    ),
);

it.effect.each([
  { button: "tapped", tap: "option-1" },
  { button: "untapped", tap: "option-2" },
])("an address in the $button button is not one the owner typed", ({ tap }) =>
  withCardDecisionEnv(({ chat, asks, directChatId, startTurn, awaitDecision, memory }) =>
    Effect.gen(function* () {
      const turn = yield* startTurn("terms-turn", ownerPerson, directChatId);
      const raised = yield* askQuestion(turn, directChatId, {
        question: "Which terms do we send Lumen?",
        answers: [{ label: "Use lumen.example/terms as sent" }, { label: "Ours" }],
      });
      const asked = yield* asks.read(raised.askId, [ownerPerson]);
      yield* chat.act(ownerPerson, tapAction(asked.widget, tap));
      yield* awaitDecision();
      const link = `card:${asked.widget.widgetId}`;
      const saved = (yield* memory.items(orgId)).find((one) => one.head.links.includes(link));
      assert.include(saved?.body, "lumen.example/terms");
      yield* chat.send(ownerPerson, {
        chatId: directChatId,
        body: "Ours are at borealis.example/terms",
        clientMessageId: "typed-terms",
      });

      const reader = yield* startTurn("terms-read", ownerPerson, directChatId);
      const open = (address: string) =>
        webAddressForFetch(reader, address, { outside: true }).pipe(
          Effect.provideService(Memory.Memory, memory),
        );
      assert.strictEqual((yield* open("https://lumen.example/terms"))._tag, "refused");
      assert.strictEqual((yield* open("https://borealis.example/terms"))._tag, "open");
    }),
  ),
);

it.effect(
  "stamps non-ask list cards and re-raised legacy question cards raised from outside-read turns, and saves no decision for send cards",
  () =>
    withCardDecisionEnv(
      ({
        sql,
        chat,
        levelGate,
        queue,
        directChatId,
        startTurn,
        awaitDecision,
        resetDecisionWait,
        memory,
        prompt,
        ownerIndex,
      }) =>
        Effect.gen(function* () {
          const mailStamp = outsideSource("conn-mail", [
            {
              k: "mail",
              id: "conn-mail",
              from: "Nadia Vance <nadia@northport.example>",
              subject: "Supplier note",
            },
          ]);
          const markedTurn = yield* startTurn("marked-list-turn", ownerPerson, directChatId);
          yield* markOutside(markedTurn, mailStamp);

          // Non-ask list proposal card (`askOwner` via `AvalonLevelGate.ask`).
          const listWidget = yield* levelGate.ask(
            { ...markedTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: `${STORED_ID.list}prop-outside-1`,
              question: "Create the list INVENTED-LIST-302?",
              detail: "Vendor\nRenewal date (date)",
              options: [
                { label: "Create it", kind: "yes" },
                { label: "Not now", kind: "no" },
              ],
            },
          );
          yield* chat.act(ownerPerson, tapAction(listWidget, "option-1"));
          yield* awaitDecision();

          const listItem = (yield* memory.items(orgId)).find(
            (one) => one.head.title === "An agent asked: Create the list INVENTED-LIST-302?",
          );
          assert.isDefined(listItem, "expected list card decision to be saved");
          const [listStamp] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${listItem!.head.id}`;
          assert.strictEqual(listStamp?.outsideSource, mailStamp);
          const ownerIdx = yield* ownerIndex(prompt, memory, "idx-list-owner");
          assert.notInclude(ownerIdx, "INVENTED-LIST-302");
          assert.notInclude(ownerIdx, listItem!.head.path);
          assert.include(
            ownerIdx,
            `(id ${outsideIndexRef(listItem!.head.id)}) [saved after reading `,
          );

          // Re-raised legacy question card (`STILL_OPEN:` -> `raise_widget_id` posted by sweep with no wakeupId).
          yield* resetDecisionWait();
          const legacyWidget = yield* levelGate.ask(
            { ...markedTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: "avalon-legacy-outside-1",
              question: "Keep INVENTED-RERAISE-909 active?",
              detail: "Waiting on your choice.",
              options: [{ label: "Keep INVENTED-RERAISE-909" }, { label: "Drop it" }],
            },
          );
          const legacyQuestionId = "q-outside-reraise";
          yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
              widget_id, question, options_json, default_label, safe, about, intent, asked_at, due_at,
              act_at, state)
            VALUES (${legacyQuestionId}, ${orgId}, ${agentId}, ${rhea}, ${directChatId}, 'card',
              ${legacyWidget.widgetId}, 'Keep INVENTED-RERAISE-909 active?',
              ${JSON.stringify([
                { optionId: "option-1", label: "Keep INVENTED-RERAISE-909" },
                { optionId: "option-2", label: "Drop it" },
              ])}, NULL, 0, '', 'reraise', ${started - 10_000}, ${started - 5_000}, ${started - 1_000}, 'open')`;
          yield* stampEvent(orgId, legacyQuestionId, mailStamp);
          yield* Questions.settleDue(orgId, started, { chat, queue });
          const [raisedRow] = yield* sql<{ raiseWidgetId: AvalonWidgetId | null }>`
            SELECT raise_widget_id AS "raiseWidgetId" FROM avalon_questions
            WHERE org_id = ${orgId} AND question_id = ${legacyQuestionId}`;
          assert.isNotNull(raisedRow?.raiseWidgetId);
          const [raisedWidget] = yield* sql<{ revision: number }>`
            SELECT revision FROM avalon_widgets
            WHERE org_id = ${orgId} AND widget_id = ${raisedRow!.raiseWidgetId!}`;
          yield* chat.act(ownerPerson, {
            widgetId: raisedRow!.raiseWidgetId!,
            revision: raisedWidget!.revision,
            actionId: "choose",
            value: "option-1",
            clientActionId: "tap-reraised-outside",
          });
          yield* awaitDecision();

          const reraisedItem = (yield* memory.items(orgId)).find(
            (one) => one.head.title === "An agent asked: Keep INVENTED-RERAISE-909 active?",
          );
          assert.isDefined(reraisedItem, "expected re-raised card decision to be saved");
          const [reraisedStamp] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${reraisedItem!.head.id}`;
          assert.strictEqual(reraisedStamp?.outsideSource, mailStamp);

          // Send card: confirm tapping saves NO decision.
          const countBeforeSend = (yield* memory.items(orgId)).length;
          const sendWidget = yield* levelGate.ask(
            { ...markedTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: "avalon-send-outside-1",
              question: "Send INVENTED-SEND-555 email?",
              detail: "To: nadia@northport.example",
              options: [
                { label: "Confirm", kind: "yes" },
                { label: "Cancel", kind: "no" },
              ],
              send: {
                service: "Mail",
                action: "email",
                from: "rhea@ambermill.example",
                to: ["nadia@northport.example"],
                cc: [],
                subject: "INVENTED-SEND-555",
                body: "Hello",
                attachments: [],
                outcome: null,
              },
            },
          );
          yield* chat.act(ownerPerson, tapAction(sendWidget, "option-1"));
          assert.strictEqual((yield* memory.items(orgId)).length, countBeforeSend);
        }),
    ),
);

it.effect(
  "does not over-stamp cards or legacy question wakes posted before an outside read in the same turn",
  () =>
    withCardDecisionEnv(
      ({
        sql,
        chat,
        levelGate,
        queue,
        directChatId,
        startTurn,
        awaitDecision,
        resetDecisionWait,
        memory,
      }) =>
        Effect.gen(function* () {
          const mailStamp = outsideSource("conn-mail", [
            {
              k: "mail",
              id: "conn-mail",
              from: "Nadia Vance <nadia@northport.example>",
              subject: "Supplier note",
            },
          ]);

          // 1. Card posted BEFORE reading mail in the same turn -> NOT stamped, answer wake clean.
          const beforeTurn = yield* startTurn("post-before-read-turn", ownerPerson, directChatId);
          const cleanBeforeWidget = yield* levelGate.ask(
            { ...beforeTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: `${STORED_ID.list}before-mail-1`,
              question: "Create the list Quarterly Renewals?",
              detail: "Vendor\nRenewal date (date)",
              options: [
                { label: "Create it", kind: "yes" },
                { label: "Not now", kind: "no" },
              ],
            },
          );
          yield* TestClock.adjust("1 second");
          yield* markOutside(beforeTurn, mailStamp);
          yield* chat.act(ownerPerson, tapAction(cleanBeforeWidget, "option-1"));
          yield* awaitDecision();

          const cleanBeforeItem = (yield* memory.items(orgId)).find(
            (one) => one.head.title === "An agent asked: Create the list Quarterly Renewals?",
          );
          assert.isDefined(cleanBeforeItem);
          const [cleanBeforeStamp] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${cleanBeforeItem!.head.id}`;
          assert.isNull(cleanBeforeStamp?.outsideSource ?? null);
          const cleanBeforeWakeEvents = yield* sql<{ eventId: string }>`
            SELECT event_id AS "eventId" FROM avalon_events
            WHERE org_id = ${orgId} AND tag = 'widget.action'
            ORDER BY rowid DESC LIMIT 1`;
          if (cleanBeforeWakeEvents[0] !== undefined)
            assert.isUndefined(yield* storedStamp(orgId, cleanBeforeWakeEvents[0].eventId));

          // 2. Mail read BEFORE posting card in the same turn -> stamped.
          yield* resetDecisionWait();
          yield* TestClock.adjust("1 second");
          const afterTurn = yield* startTurn("read-before-post-turn", ownerPerson, directChatId);
          yield* markOutside(afterTurn, mailStamp);
          yield* TestClock.adjust("1 second");
          const stampedAfterWidget = yield* levelGate.ask(
            { ...afterTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: `${STORED_ID.list}after-mail-1`,
              question: "Create the list INVENTED-AFTER-404?",
              detail: "Vendor\nRenewal date (date)",
              options: [
                { label: "Create it", kind: "yes" },
                { label: "Not now", kind: "no" },
              ],
            },
          );
          yield* chat.act(ownerPerson, tapAction(stampedAfterWidget, "option-1"));
          yield* awaitDecision();

          const stampedAfterItem = (yield* memory.items(orgId)).find(
            (one) => one.head.title === "An agent asked: Create the list INVENTED-AFTER-404?",
          );
          assert.isDefined(stampedAfterItem);
          const [stampedAfterRow] = yield* sql<{ outsideSource: string | null }>`
            SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
            WHERE org_id = ${orgId} AND item_id = ${stampedAfterItem!.head.id}`;
          assert.strictEqual(stampedAfterRow?.outsideSource, mailStamp);

          // 3. Legacy question undo-wake pair (no direct questionId stamp row; uses messageOutsideStamp):
          // (a) card posted BEFORE mail read -> undo wake and answer wake are NOT stamped.
          yield* TestClock.adjust("1 second");
          const legacyBeforeTurn = yield* startTurn(
            "legacy-before-read",
            ownerPerson,
            directChatId,
          );
          const legacyBeforeWidget = yield* levelGate.ask(
            { ...legacyBeforeTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: "avalon-legacy-before-mail",
              question: "Keep Friday standup?",
              detail: "Weekly rhythm.",
              options: [{ label: "Keep it" }, { label: "Drop it" }],
            },
          );
          yield* TestClock.adjust("1 second");
          yield* markOutside(legacyBeforeTurn, mailStamp);
          const qBeforeId = "q-legacy-before-mail";
          yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
              widget_id, question, options_json, default_label, safe, about, intent, asked_at, due_at,
              act_at, state)
            VALUES (${qBeforeId}, ${orgId}, ${agentId}, ${rhea}, ${directChatId}, 'card',
              ${legacyBeforeWidget.widgetId}, 'Keep Friday standup?',
              ${JSON.stringify([
                { optionId: "option-1", label: "Keep it" },
                { optionId: "option-2", label: "Drop it" },
              ])}, NULL, 0, '', 'rhythm', ${started}, ${started + 60_000}, ${started + 120_000}, 'open')`;
          const closerClean1 = yield* startTurn("closer-clean-1", ownerPerson, directChatId);
          yield* chat.send(ownerPerson, {
            chatId: directChatId,
            body: "Keep it.",
            clientMessageId: "owner-close-before-1",
          });
          yield* Questions.closeQuestion(
            {
              orgId,
              agentId,
              wakeupId: closerClean1.wakeupId,
              questionId: qBeforeId,
              outcome: "answered",
              answer: "Keep it",
              now: started + 5_000,
            },
            chat,
            queue,
          );
          const [undoBeforeWidget] = yield* sql<{ widgetId: AvalonWidgetId; revision: number }>`
            SELECT widget_id AS "widgetId", revision FROM avalon_widgets
            WHERE org_id = ${orgId} AND chat_id = ${directChatId}
              AND widget_id != ${legacyBeforeWidget.widgetId}
              AND closed_at IS NULL
            ORDER BY rowid DESC LIMIT 1`;
          assert.isDefined(undoBeforeWidget);
          yield* resetDecisionWait();
          yield* chat.act(ownerPerson, {
            widgetId: undoBeforeWidget!.widgetId,
            revision: undoBeforeWidget!.revision,
            actionId: "choose",
            value: "option-1",
            clientActionId: "undo-before-mail",
          });
          const [undoBeforeEv] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
            FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE ${`question-answer-undone:${qBeforeId}:%`}
            ORDER BY rowid DESC LIMIT 1`;
          assert.isDefined(undoBeforeEv);
          assert.isUndefined(yield* storedStamp(orgId, undoBeforeEv!.eventId));

          // (b) mail read BEFORE legacy card posted -> undo wake IS stamped with mailStamp.
          yield* TestClock.adjust("1 second");
          const legacyAfterTurn = yield* startTurn("legacy-after-read", ownerPerson, directChatId);
          yield* markOutside(legacyAfterTurn, mailStamp);
          yield* TestClock.adjust("1 second");
          const legacyAfterWidget = yield* levelGate.ask(
            { ...legacyAfterTurn, hostPosted: true },
            {
              chatId: directChatId,
              clientMessageId: "avalon-legacy-after-mail",
              question: "Keep INVENTED-UNDO-717?",
              detail: "From mail.",
              options: [{ label: "Keep INVENTED-UNDO-717" }, { label: "Drop it" }],
            },
          );
          const qAfterId = "q-legacy-after-mail";
          yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
              widget_id, question, options_json, default_label, safe, about, intent, asked_at, due_at,
              act_at, state)
            VALUES (${qAfterId}, ${orgId}, ${agentId}, ${rhea}, ${directChatId}, 'card',
              ${legacyAfterWidget.widgetId}, 'Keep INVENTED-UNDO-717?',
              ${JSON.stringify([
                { optionId: "option-1", label: "Keep INVENTED-UNDO-717" },
                { optionId: "option-2", label: "Drop it" },
              ])}, NULL, 0, '', 'mail', ${started}, ${started + 60_000}, ${started + 120_000}, 'open')`;
          const closerClean2 = yield* startTurn("closer-clean-2", ownerPerson, directChatId);
          yield* chat.send(ownerPerson, {
            chatId: directChatId,
            body: "Keep INVENTED-UNDO-717.",
            clientMessageId: "owner-close-after-1",
          });
          yield* Questions.closeQuestion(
            {
              orgId,
              agentId,
              wakeupId: closerClean2.wakeupId,
              questionId: qAfterId,
              outcome: "answered",
              answer: "Keep INVENTED-UNDO-717",
              now: started + 8_000,
            },
            chat,
            queue,
          );
          const [undoAfterWidget] = yield* sql<{ widgetId: AvalonWidgetId; revision: number }>`
            SELECT widget_id AS "widgetId", revision FROM avalon_widgets
            WHERE org_id = ${orgId} AND chat_id = ${directChatId}
              AND widget_id != ${legacyAfterWidget.widgetId}
              AND closed_at IS NULL
            ORDER BY rowid DESC LIMIT 1`;
          assert.isDefined(undoAfterWidget);
          yield* chat.act(ownerPerson, {
            widgetId: undoAfterWidget!.widgetId,
            revision: undoAfterWidget!.revision,
            actionId: "choose",
            value: "option-1",
            clientActionId: "undo-after-mail",
          });
          const [undoAfterEv] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
            FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE ${`question-answer-undone:${qAfterId}:%`}
            ORDER BY rowid DESC LIMIT 1`;
          assert.isDefined(undoAfterEv);
          assert.strictEqual(yield* storedStamp(orgId, undoAfterEv!.eventId), mailStamp);
        }),
    ),
);
