import { STORED_ID } from "@t3tools/contracts";
import { AvalonScheduled } from "../scheduled/AvalonScheduled.ts";
import { registerLeadToolkit } from "../mcp/registerToolkit.ts";
import * as HelpersMcp from "./helpersMcp.ts";
import * as HelperBatch from "./helperBatch.ts";
import * as SalesMcp from "../sales/mcp.ts";
import * as ConnectionsMcp from "../connections/mcp.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Routines from "../triggers/routines.ts";
import * as DeferralFlow from "../triggers/deferralFlow.ts";
import * as ScheduledTasks from "../triggers/scheduledTasks.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import * as Watchdogs from "../triggers/watchdogs.ts";
import * as HostBackupCheck from "../host/backupCheck.ts";
import * as CacheDaily from "../host/cacheDaily.ts";
import * as RunningSpend from "../host/runningSpend.ts";
import * as SessionUpkeep from "../host/sessionUpkeep.ts";
import * as OfflineCatchUp from "../host/offlineCatchUp.ts";
import * as GithubReaders from "../triggers/githubReaders.ts";
import { AvalonDeferralGithubReader } from "../triggers/deferralGithub.ts";
import * as OwnerCheck from "../triggers/ownerCheck.ts";
import * as TriggerScheduler from "../triggers/AvalonTriggerScheduler.ts";
import * as TriggerStore from "../triggers/AvalonTriggerStore.ts";
import * as TriggerInbox from "../triggers/AvalonTriggerInbox.ts";
import * as TriggerService from "../triggers/AvalonTriggerService.ts";
import * as OwnerTimeZone from "../triggers/ownerTimeZone.ts";
import { forkParked } from "../../serverActivation.ts";
import * as OwnerNotices from "./OwnerNotices.ts";
import * as Option from "effect/Option";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import { makeDecisionOutsideStampRepairRunner } from "../memory/repairDecisionOutsideStamps.ts";
import { collectBlobGarbage } from "../storage/BlobRefs.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as Cause from "effect/Cause";
import * as Stream from "effect/Stream";
import type { AvalonOrgId } from "@t3tools/contracts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import * as Clock from "effect/Clock";
import * as Scan from "../memory/secretScan.ts";
import * as LeadMemory from "./LeadMemory.ts";
import * as Cache from "../memory/MemoryCache.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import { handlers } from "./mcp/handlers.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
import { handlers as placeHandlers, AvalonPlaceToolkit } from "../featureMap/placeTool.ts";
import { handlers as workHandlers } from "../work/mcp/handlers.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { handlers as documentHandlers, AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import * as Render from "../gendocs/render.ts";
import * as Workspace from "../gendocs/workspace.ts";
import { handlers as docHandlers } from "../docs/mcp/docHandlers.ts";
import { handlers as statementHandlers } from "../work/mcp/statementHandlers.ts";
import * as Bills from "../bills/bills.ts";
import * as AvalonAttachmentStore from "../chat/AvalonAttachmentStore.ts";
import { handlers as billHandlers } from "../bills/mcp/billHandlers.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonStatementToolkit } from "../work/mcp/statementTools.ts";
import * as ArrivalFeed from "../arrivals/ArrivalFeed.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { handlers as pulseHandlers, AvalonPulseToolkit } from "../pulse/mcp.ts";
import { importWork } from "../work/importWork.ts";
import { fillDraftAmounts, reportIssuedWithoutAmount } from "../gendocs/amounts.ts";
import { countedEntry } from "../work/recordRows.ts";
import * as AvalonLeadRegistry from "./AvalonLeadRegistry.ts";
import { AvalonLeadPrompt } from "./LeadPrompt.ts";
import { AvalonTurnContent } from "./turn/content.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import * as ReplyBridge from "../reply/AvalonReplyBridge.ts";
import * as RoutineContent from "./RoutineContent.ts";
import * as LeadDelivery from "./LeadDelivery.ts";
import * as AvalonStop from "./AvalonStop.ts";
import { watchPausedRuns } from "./pauseWatch.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import * as DreamRunner from "../dreaming/DreamRunner.ts";
import * as DreamSession from "../dreaming/DreamSession.ts";
import * as Handoff from "./Handoff.ts";
import * as GitHubWatch from "../github/GitHubWatch.ts";
import * as TaskWake from "./TaskWake.ts";
import * as DelegatedTasks from "./DelegatedTasks.ts";
import * as ChatWake from "./ChatWake.ts";
import { archiveEarlierAvalonProjects } from "./leadProject.ts";

export class AvalonLeadStartupError extends Schema.TaggedError<AvalonLeadStartupError>()(
  "AvalonLeadStartupError",
  {
    stage: Schema.Literal("startup"),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export function containStartup<A, E, R>(layer: Layer.Layer<A, E, R>) {
  return Layer.effectDiscard(Effect.void).pipe(
    Layer.provide(layer),
    Layer.catchCause((cause) =>
      Layer.effectDiscard(
        Effect.logError(
          "Avalon startup failed; Avalon disabled",
          new AvalonLeadStartupError({ stage: "startup", cause }),
        ),
      ),
    ),
  );
}

const routineRuntime = Layer.mergeAll(
  Routines.layer,
  ScheduledTasks.layerWithHandler.pipe(Layer.provide(DeferralFlow.layer)),
  GitHubWatch.liveLayer,
  Watchdogs.layer,
  HostBackupCheck.layer,
  RunningSpend.layer,
  CacheDaily.jobLayer,
  SessionUpkeep.layer,
  AvalonPulse.layer,
  ArrivalFeed.liveLayer,
).pipe(
  Layer.provideMerge(LeadDelivery.sweepLayer),
  Layer.provideMerge(TriggerScheduler.layer),
  Layer.provideMerge(Layer.mergeAll(TriggerStore.layer, TriggerInbox.layer)),
  // Avalon builds in its contained startup scope; orchestration runtime does not expose its scheduler.
  Layer.provideMerge(
    Layer.effect(
      Scheduler.Scheduler,
      Effect.gen(function* () {
        const scheduler = yield* Scheduler.Scheduler;
        const initialPass = yield* OfflineCatchUp.InitialPass;
        return initialPass?.observe(scheduler) ?? scheduler;
      }),
    ).pipe(Layer.provide(Scheduler.layer)),
  ),
);
const dreamRuntime = DreamRunner.layer.pipe(
  Layer.provide(DreamSession.layer),
  Layer.provide(Scan.layer),
  Layer.provide(Cache.layer),
);

/** A failed sweep is retried by the next pass, which also finishes one a crash cut short. */
const stripQuotes = (writer: Writer.MemoryWriter["Service"], orgId: AvalonOrgId) =>
  writer.stripQuotes(orgId).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon could not drop the quotes of deleted messages", {
        orgId,
        cause: Cause.pretty(cause),
      }),
    ),
  );

/**
 * At start, then every five minutes: reconciles retired memory's sharing and scrubs quotes of
 * deleted messages from `ScopedMemoryStore`.
 */
const memoryMaintenance = Effect.fn("AvalonMemory.maintenanceDue")(function* (
  writer: Option.Option<Writer.MemoryWriter["Service"]>,
) {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* Effect.serviceOption(BlobStore.BlobStore);
  const store = yield* Effect.serviceOption(ScopedMemoryStore.ScopedMemoryStore);
  const refresh = yield* Effect.serviceOption(AvalonRefreshObserver);
  const repairDecisions = makeDecisionOutsideStampRepairRunner();
  let due = 0;
  return Effect.gen(function* () {
    if (Option.isNone(writer)) return;
    const now = yield* Clock.currentTimeMillis;
    if (now < due) return;
    due = now + 5 * 60_000;
    const orgs = yield* sql<{ orgId: AvalonOrgId }>`SELECT org_id AS "orgId" FROM avalon_orgs
      ORDER BY org_id`.pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(
      orgs,
      ({ orgId }) =>
        writer.value.reconcileSharing(orgId).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not reconcile retired memory's sharing", {
              orgId,
              cause: Cause.pretty(cause),
            }),
          ),
          Effect.andThen(
            Option.isNone(store)
              ? Effect.void
              : repairDecisions(orgId).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.provideService(ScopedMemoryStore.ScopedMemoryStore, store.value),
                  Effect.provideService(
                    AvalonRefreshObserver,
                    Option.getOrElse(refresh, () => ({ touch: () => Effect.void })),
                  ),
                  Effect.asVoid,
                  Effect.catchCause((cause) =>
                    Effect.logWarning("Avalon could not repair decision outside stamps", {
                      orgId,
                      cause: Cause.pretty(cause),
                    }),
                  ),
                ),
          ),
          Effect.andThen(stripQuotes(writer.value, orgId)),
        ),
      { discard: true },
    );
    if (Option.isSome(blobs)) {
      yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(BlobStore.BlobStore, blobs.value),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon could not collect unreferenced memory blobs", {
            cause: Cause.pretty(cause),
          }),
        ),
      );
    }
  });
});

/** At start, then every five minutes: bills a stopped host left mid-read are queued again. */
const billsSweep = () => {
  let due = 0;
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now < due) return;
    due = now + 5 * 60_000;
    yield* Bills.sweep();
  });
};

const runner = Layer.effectDiscard(
  Effect.gen(function* () {
    const runner = yield* WakeupRunner.WakeupRunner;
    const memory = yield* Memory.Memory;
    const stop = yield* AvalonStop.AvalonStop;
    const ownerTimeZone = yield* Effect.serviceOption(OwnerTimeZone.AvalonOwnerTimeZone);
    const scheduled = yield* Effect.serviceOption(AvalonScheduled);
    const native = yield* Effect.serviceOption(AvalonSchedules.AvalonSchedules);
    const writer = yield* Effect.serviceOption(Writer.MemoryWriter);
    const hub = yield* AvalonChatHub;
    // A cleared chat's messages are gone, so are the words memory quoted from them.
    if (Option.isSome(writer))
      yield* (yield* hub.subscribeAll).pipe(
        Stream.filter((event) => event.type === "chat.cleared"),
        Stream.runForEach((event) => stripQuotes(writer.value, event.orgId)),
        Effect.forkScoped,
      );
    // A deferral card's decision tap reads its committed item through this runtime's memory.
    const chat = yield* Effect.serviceOption(AvalonChatService);
    if (Option.isSome(chat))
      yield* chat.value.attachDeferralItems(
        (orgId, itemId) =>
          memory.readItemQuietly(orgId, itemId, "triggers").pipe(
            Effect.asSome,
            Effect.catchTags({
              MemoryNotFound: () => Effect.succeedNone,
              MemoryDuplicateId: () => Effect.succeedNone,
            }),
          ),
        yield* AvalonDeferralGithubReader,
      );
    const initialPass = yield* OfflineCatchUp.InitialPass;
    yield* Effect.gen(function* () {
      const context = yield* Layer.build(routineRuntime).pipe(
        Effect.onExit(
          (exit) => initialPass?.sourcesRegistered(Exit.isSuccess(exit)) ?? Effect.void,
        ),
      );
      yield* Context.get(context, Scheduler.Scheduler).register(
        `${STORED_ID.memoryDash}maintenance`,
        yield* memoryMaintenance(writer),
      );
      yield* Context.get(context, Scheduler.Scheduler).register("avalon-bills", billsSweep());
      yield* Layer.build(dreamRuntime.pipe(Layer.provide(Layer.succeedContext(context)))).pipe(
        Effect.catchCause((cause) => Effect.logError("Avalon dreams unavailable", { cause })),
      );
      const routines = Context.getOption(context, Routines.AvalonRoutines);
      // The watch starts from before the catch-up, so no run it stops can end unseen.
      yield* watchPausedRuns(stop);
      yield* stop.attach({ ...(yield* AvalonStop.makeFanOut(routines)), abort: runner.abort });
      if (Option.isSome(routines) && Option.isSome(ownerTimeZone))
        yield* ownerTimeZone.value.attach(routines.value);
      if (Option.isSome(native) && Option.isSome(scheduled))
        yield* scheduled.value.attach(native.value);
      const startRunner = (initialPass?.chatReady ?? Effect.void).pipe(
        Effect.withSpan("AvalonLead.waitForChatReady"),
        Effect.timeoutOrElse({
          duration: "1 minute",
          orElse: () =>
            Effect.logWarning("Avalon chat catch-up did not finish before runner startup"),
        }),
        Effect.andThen(
          runner.start.pipe(Effect.provideContext(context), Effect.withSpan("WakeupRunner.start")),
        ),
      );
      yield* startRunner;
    }).pipe(Effect.withSpan("AvalonLead.activate"), forkParked);
  }),
).pipe(
  Layer.provide(WakeupRunner.layer),
  Layer.provide(Layer.mergeAll(OwnerCheck.layer, RoutineContent.layer)),
);

const ownerNotices = OwnerNotices.layer.pipe(Layer.provide(AvalonChatRepository.layer));
// Memory captures its sync hook when the service is built.
export const memoryLayer = Memory.layer.pipe(
  Layer.provide(ownerNotices),
  Layer.provide(
    TriggerService.syncHooksLayer.pipe(
      Layer.provide(TriggerService.layer),
      Layer.provide(AvalonChatRepository.layer),
    ),
  ),
);

const withServices = <A, E, R>(entry: Layer.Layer<A, E, R>) =>
  entry.pipe(
    Layer.provide(LeadDelivery.serviceLayer),
    Layer.provide(
      Layer.mergeAll(
        AvalonLeadRegistry.layer,
        AvalonLeadPrompt.layer,
        AvalonTurnContent.layer,
      ).pipe(Layer.provideMerge(AvalonChatRepository.layer)),
    ),
    Layer.provide(ownerNotices),
    Layer.provide(AvalonPersistence.layer),
  );

const registration = Layer.mergeAll(
  HelpersMcp.registration,
  SalesMcp.registration,
  registerLeadToolkit(AvalonLeadToolkit, handlers),
  registerLeadToolkit(AvalonWorkToolkit, workHandlers),
  registerLeadToolkit(AvalonPlaceToolkit, placeHandlers),
  registerLeadToolkit(AvalonDocsToolkit, docHandlers),
  registerLeadToolkit(AvalonStatementToolkit, statementHandlers),
  registerLeadToolkit(AvalonBillToolkit, billHandlers).pipe(
    Layer.provide(AvalonAttachmentStore.layer),
  ),
  registerLeadToolkit(AvalonDocumentToolkit, documentHandlers),
  registerLeadToolkit(AvalonPulseToolkit, pulseHandlers),
);
// The owner's Undo on a memory change card and a card decision's save run on this writer.
const memoryWriter = Layer.effectDiscard(
  Effect.gen(function* () {
    const writer = yield* Writer.MemoryWriter;
    const memory = yield* Memory.Memory;
    const memoryChanges = yield* Effect.serviceOption(AvalonMemoryChanges);
    if (Option.isNone(memoryChanges)) return;
    yield* memoryChanges.value.attachWriter({
      undo: writer.undoChange,
      relabel: writer.relabel,
      retire: writer.retire,
      restore: writer.restore,
      recordDecision: writer.recordDecision,
      readRulesBook: writer.readRulesBook,
      saveRulesBook: writer.saveRulesBook,
      items: (orgId) => memory.items(orgId),
      snapshot: (orgId) => memory.snapshotItems(orgId),
    });
  }),
);
const toolkit = Layer.merge(LeadMemory.layer, memoryWriter).pipe(
  Layer.provideMerge(AvalonSchedules.layer),
  Layer.provideMerge(Writer.layer),
  Layer.provide(LeadMemory.authority),
  Layer.provide(Cache.layer),
  Layer.provide(Scan.layer),
  Layer.provide(
    Layer.succeed(Writer.MemoryWriterHooks, {
      notify: Effect.fn("AvalonMemoryWriter.notify")((notice) =>
        Effect.logWarning("Avalon memory writer refused commit", {
          orgId: notice.orgId,
          wakeupId: notice.wakeupId,
          errorTag: notice.error._tag,
        }),
      ),
    }),
  ),
);

export const layer = withServices(
  Layer.merge(runner, ChatWake.layer).pipe(Layer.provide(ReplyBridge.layer)),
).pipe(Layer.provide(memoryLayer), Layer.provide(GithubReaders.layer));
// Documents render on this server; agents' own files and recipe drafts come through it too.
const documents = Render.layer.pipe(Layer.provideMerge(Workspace.layer));
// Once per item, at every start: what leads tracked before Work existed becomes entries.
const workImport = Layer.effectDiscard(
  Effect.gen(function* () {
    const memory = yield* Memory.Memory;
    const { repositories } = yield* MemoryConfig.MemoryConfig;
    yield* Effect.forEach(
      repositories,
      ({ orgId }) =>
        Effect.gen(function* () {
          const items = yield* memory.items(orgId, "triggers");
          const imported = yield* importWork(
            orgId,
            items.map((item) => item.head),
          );
          if (imported.memory > 0)
            yield* Effect.logInfo("Avalon brought earlier tracking into Work", {
              orgId,
              ...imported,
            });
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon Work import failed; the next start tries again", {
              orgId,
              cause: Cause.pretty(cause),
            }),
          ),
        ),
      { discard: true },
    ).pipe(forkParked);
  }),
);
// At every start: each issued invoice left with no amount is named to the owner once; no amount is
// written (`gendocs/amounts.ts`).
const issuedAmounts = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // A startup scan across orgs: only those holding such an invoice not yet named.
    const orgs = yield* sql<{ orgId: AvalonOrgId }>`SELECT DISTINCT n.org_id AS "orgId"
      FROM avalon_issued_numbers n
      JOIN avalon_records r ON r.org_id = n.org_id AND r.record_id = n.record_id
      WHERE n.register_id = 'invoices' AND r.amount_minor IS NULL AND ${countedEntry(sql)}
        AND NOT EXISTS (SELECT 1 FROM avalon_amount_notices a
          WHERE a.org_id = n.org_id AND a.record_id = n.record_id)
      ORDER BY n.org_id`;
    yield* Effect.forEach(
      orgs,
      ({ orgId }) =>
        reportIssuedWithoutAmount(orgId).pipe(
          Effect.tap((done) =>
            Effect.logInfo("Avalon named issued invoices with no amount to the owner", {
              orgId,
              reported: done.reported.length,
              kept: done.kept.length,
            }),
          ),
        ),
      { discard: true },
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "Avalon couldn't name issued invoices with no amount; the next start tries again",
        {
          cause: Cause.pretty(cause),
        },
      ),
    ),
    forkParked,
  ),
);
// At every start: a draft with a document and no amount takes its document's (`gendocs/amounts.ts`).
const draftAmounts = Layer.effectDiscard(
  fillDraftAmounts().pipe(
    Effect.tap((filled) =>
      filled === 0
        ? Effect.void
        : Effect.logInfo("Avalon gave drafts their documents' amounts", { filled }),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "Avalon couldn't give drafts their documents' amounts; the next start tries again",
        {
          cause: Cause.pretty(cause),
        },
      ),
    ),
    forkParked,
  ),
);
// Once per project, at every start: Avalon's projects from before it archived them at creation.
const earlierProjects = Layer.effectDiscard(
  archiveEarlierAvalonProjects().pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "Avalon couldn't archive its earlier projects; the next start tries again",
        {
          cause: Cause.pretty(cause),
        },
      ),
    ),
    forkParked,
  ),
);
const production = withServices(
  Layer.mergeAll(
    runner,
    ChatWake.layer,
    registration,
    TaskWake.layer,
    HelperBatch.sweepLayer,
    DelegatedTasks.layer,
    workImport,
    issuedAmounts,
    draftAmounts,
    earlierProjects,
  ).pipe(
    Layer.provide(ReplyBridge.layer),
    Layer.provideMerge(documents),
    Layer.provideMerge(Handoff.layer),
    Layer.provideMerge(toolkit),
    Layer.provide(OfflineCatchUp.layer),
  ),
);

const configured = <R, R2>(
  entry: Layer.Layer<never, never, R>,
  withoutMemory: Layer.Layer<never, never, R2>,
) => {
  const withMemory = (config: ReturnType<typeof MemoryConfig.layer>) =>
    entry.pipe(
      Layer.provide(memoryLayer),
      Layer.provide(GithubReaders.layer),
      Layer.provide(config),
    );
  type WithMemory = ReturnType<typeof withMemory>;
  type Runtime = Layer.Layer<never, Layer.Error<WithMemory>, Layer.Services<WithMemory> | R2>;
  const selected = Effect.gen(function* () {
    const repositories = yield* MemoryConfig.configuredRepositories;
    return withMemory(MemoryConfig.layer(repositories));
  }).pipe(Effect.map((layer): Runtime => layer));
  return Layer.unwrap(selected).pipe(
    Layer.catchCause((cause) =>
      Layer.merge(containStartup(Layer.effectDiscard(Effect.failCause(cause))), withoutMemory),
    ),
  );
};

/** Avalon's agent runtime as the server builds it, inside the Avalon MCP endpoint (`avalon/mcp/layer.ts`). */
export const layerRuntime = configured(containStartup(production), Layer.empty);

export const layerRuntimeWithConnections = configured(
  Layer.merge(containStartup(production), ConnectionsMcp.registrationWithMemory),
  ConnectionsMcp.registration,
);
