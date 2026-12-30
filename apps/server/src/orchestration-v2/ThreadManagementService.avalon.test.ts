import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2StoredEvent,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSettings from "../serverSettings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { traceSqlRouting } from "../persistence/testkit/SqliteRouting.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

type Continues = "restartContinuationOfRunId" | "usageLimitContinuationOfRunId";
type RunRow = Pick<OrchestrationV2Run, "id" | "ordinal" | "status"> &
  Partial<Record<Continues, RunId>>;

const projectId = ProjectId.make("project:wait-continuation");
const threadId = ThreadId.make("thread:wait-continuation");
const cut = RunId.make("run:wait-continuation:cut");
const unrelated = RunId.make("run:wait-continuation:unrelated");
const continued = RunId.make("run:wait-continuation:continued");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "gpt-5" };

const layerReceiptsTest = CommandReceiptStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
);

/**
 * The projection store on a real SQLite file with one thread, and ThreadManagementService reading
 * it through the orchestrator, as the server wires them.
 */
const onDisk = <A, E>(
  body: (input: {
    readonly putRun: (run: RunRow) => Effect.Effect<void>;
    readonly putMessage: (runId: RunId, text: string) => Effect.Effect<void>;
    readonly service: ThreadManagementService.ThreadManagementService["Service"];
    readonly runUpdates: Queue.Queue<OrchestrationV2StoredEvent>;
    readonly subscribed: Deferred.Deferred<void>;
    readonly setPending: (pending: (run: OrchestrationV2Run) => boolean) => void;
  }) => Effect.Effect<A, E, ProjectionStore.ProjectionStoreV2 | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "avalon-wait-" });
    const layerFile = ProjectionStore.layer.pipe(
      Layer.provide(NodeCrypto.layerDigest),
      Layer.provideMerge(SqlitePersistence.layerFromPath(path.join(directory, "statev2.sqlite"))),
      Layer.provide(NodeServices.layer),
    );
    return yield* Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      yield* store.apply({
        type: "thread.created",
        id: EventId.make("event:wait-continuation:thread"),
        threadId,
        occurredAt: now,
        payload: {
          id: threadId,
          projectId,
          title: "Usage-limit wait",
          providerInstanceId,
          modelSelection,
          createdBy: "user",
          creationSource: "web",
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      });
      const putRun = (run: RunRow) =>
        store
          .apply({
            type: "run.updated",
            id: EventId.make(`event:wait-continuation:${run.id}:${run.status}`),
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: {
              ...run,
              threadId,
              providerInstanceId,
              modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make(`message:${run.id}`),
              rootNodeId: NodeId.make(`node:${run.id}`),
              activeAttemptId: null,
              requestedAt: now,
              startedAt: now,
              completedAt: run.status === "running" ? null : now,
              checkpointId: null,
              contextHandoffId: null,
            },
          })
          .pipe(Effect.orDie);
      const putMessage = (runId: RunId, text: string) =>
        store
          .apply({
            type: "message.updated",
            id: EventId.make(`event:wait-continuation:message:${runId}`),
            threadId,
            runId,
            occurredAt: now,
            payload: {
              id: MessageId.make(`message:${runId}`),
              threadId,
              runId,
              nodeId: null,
              role: "user",
              text,
              attachments: [],
              streaming: false,
              createdBy: "agent",
              creationSource: "server",
              createdAt: now,
              updatedAt: now,
            },
          })
          .pipe(Effect.orDie);
      const runUpdates = yield* Queue.unbounded<OrchestrationV2StoredEvent>();
      const subscribed = yield* Deferred.make<void>();
      let pending = (_run: OrchestrationV2Run) => false;
      // Built in the test's scope, because the service keeps a scoped cache.
      const service = Context.get(
        yield* Layer.build(
          ThreadManagementService.layer.pipe(
            Layer.provide(Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({})),
            Layer.provide(
              Layer.mock(Orchestrator.OrchestratorV2)({
                getThreadEventSequence: () => Effect.succeed(0),
                restartContinuationPending: (run) => Effect.succeed(pending(run)),
                awaitRestartContinuation: () => Effect.never,
                recoveredQuestionPending: () => Effect.succeed(false),
                delegatedTaskResultPending: () => Effect.succeed(false),
                streamStoredEventsFrom: (input) =>
                  input?.eventType === "run.updated"
                    ? Stream.fromEffect(Deferred.succeed(subscribed, undefined)).pipe(
                        Stream.drain,
                        Stream.concat(Stream.fromQueue(runUpdates)),
                      )
                    : Stream.never,
                getThreadRecords: (id, fields, filter) =>
                  store
                    .getThreadRecords(id, fields, filter)
                    .pipe(
                      Effect.mapError(
                        (cause) =>
                          new Orchestrator.OrchestratorProjectionError({ threadId: id, cause }),
                      ),
                    ),
              }),
            ),
            Layer.provide(ServerSettings.layerTest()),
            Layer.provide(layerReceiptsTest),
          ),
        ),
        ThreadManagementService.ThreadManagementService,
      );
      return yield* body({
        putRun,
        putMessage,
        service,
        runUpdates,
        subscribed,
        setPending: (next) => {
          pending = next;
        },
      });
    }).pipe(Effect.provide(layerFile));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect.each(["restartContinuationOfRunId", "usageLimitContinuationOfRunId"] as const)(
  "waitForThread on a cut run answers with the run that continues it (%s), read from SQLite",
  (continues) =>
    onDisk(({ putRun, service }) =>
      Effect.gen(function* () {
        yield* putRun({ id: cut, ordinal: 1, status: "failed" });
        // Another message ran in between; only the linked run continues the cut one.
        yield* putRun({ id: unrelated, ordinal: 2, status: "completed" });
        yield* putRun({ id: continued, ordinal: 3, status: "completed", [continues]: cut });

        const { queries, trace } = traceSqlRouting();
        const result = yield* trace(
          service.waitForThread({ projectId, threadId, runId: cut, timeoutMs: 1_000 }),
        );

        expect(result).toMatchObject({
          timedOut: false,
          run: { id: continued, status: "completed" },
        });
        // Both hops seek an index; neither walks the thread's runs.
        const sql = yield* SqlClient.SqlClient;
        const statement = queries.find(({ query }) =>
          query.includes("usageLimitContinuationOfRunId"),
        )!.query;
        const plan = yield* sql.unsafe<{ detail: string }>(
          `EXPLAIN QUERY PLAN ${statement}`,
          statement
            .split("?")
            .slice(1)
            .map(() => null),
        );
        const details = plan.map(({ detail }) => detail).join("\n");
        expect(details).toMatch(
          /SEARCH continuation USING INDEX orchestration_v2_projection_runs_thread_ordinal_idx \(thread_id=\? AND ordinal>\?\)/,
        );
        expect(details).toMatch(/SEARCH cut USING INDEX \w+ \(run_id=\?\)/);
        expect(details).not.toMatch(/SCAN (cut|continuation)\b/);
      }),
    ),
);

it.effect("waitForThread waits for a usage-limit continuation that starts while it waits", () =>
  onDisk(({ putRun, service, runUpdates, subscribed, setPending }) =>
    Effect.gen(function* () {
      yield* putRun({ id: cut, ordinal: 1, status: "failed" });
      setPending((run) => run.id === cut);
      const fiber = yield* service
        .waitForThread({ projectId, threadId, runId: cut, timeoutMs: 60 * 60 * 1_000 })
        .pipe(Effect.forkChild);
      yield* Effect.raceFirst(Deferred.await(subscribed), Fiber.await(fiber));

      const continuation = {
        id: continued,
        ordinal: 2,
        usageLimitContinuationOfRunId: cut,
      } as const;
      yield* putRun({ ...continuation, status: "running" });
      setPending(() => false);
      yield* Queue.offer(runUpdates, {
        sequence: 1,
        event: { threadId, type: "run.updated", payload: { ...continuation, status: "running" } },
      } as unknown as OrchestrationV2StoredEvent);
      yield* putRun({ ...continuation, status: "completed" });
      yield* Queue.offer(runUpdates, {
        sequence: 2,
        event: { threadId, type: "run.updated", payload: { ...continuation, status: "completed" } },
      } as unknown as OrchestrationV2StoredEvent);

      expect(yield* Fiber.join(fiber)).toMatchObject({
        timedOut: false,
        run: { id: continued, status: "completed" },
      });
    }),
  ),
);

it.effect("a run's delegated work keeps the run that continues it after a usage limit", () =>
  onDisk(({ putRun, putMessage, service }) =>
    Effect.gen(function* () {
      yield* putRun({ id: cut, ordinal: 1, status: "failed" });
      yield* putRun({
        id: continued,
        ordinal: 2,
        status: "completed",
        usageLimitContinuationOfRunId: cut,
      });
      // What usage-limit recovery sends: no notification, so it reads like a later send.
      yield* putMessage(continued, "Continue where you left off.");

      const result = yield* service.waitForThread({
        projectId,
        threadId,
        runId: cut,
        timeoutMs: 1_000,
        untilDelegatedWorkSettled: true,
      });

      expect(result).toMatchObject({
        timedOut: false,
        run: { id: continued },
        resultRun: { id: continued, status: "completed" },
      });
    }),
  ),
);

it.effect.each([
  { first: "usageLimitContinuationOfRunId", second: "restartContinuationOfRunId" },
  { first: "restartContinuationOfRunId", second: "usageLimitContinuationOfRunId" },
] as const)(
  "waiting on the continuation includes only its ancestors' open tasks ($first then $second)",
  ({ first, second }) =>
    onDisk(({ putRun, service, subscribed }) =>
      Effect.gen(function* () {
        const middle = RunId.make("run:wait-continuation:middle");
        yield* putRun({ id: unrelated, ordinal: 1, status: "completed" });
        yield* putRun({ id: cut, ordinal: 2, status: "failed" });
        yield* putRun({ id: middle, ordinal: 3, status: "failed", [first]: cut });
        yield* putRun({ id: continued, ordinal: 4, status: "completed", [second]: middle });

        const store = yield* ProjectionStore.ProjectionStoreV2;
        const driver = ProviderDriverKind.make(providerInstanceId);
        const now = yield* DateTime.now;
        const task = (runId: RunId, status: "running" | "completed") => {
          const nodeId = NodeId.make(`task:${runId}`);
          return store.apply({
            type: "subagent.updated",
            id: EventId.make(`event:${nodeId}:${status}`),
            threadId,
            runId,
            nodeId,
            driver,
            providerInstanceId,
            occurredAt: now,
            payload: {
              id: nodeId,
              threadId,
              runId,
              parentNodeId: NodeId.make(`node:${runId}`),
              origin: "app_owned",
              createdBy: "agent",
              driver,
              providerInstanceId,
              providerThreadId: null,
              childThreadId: ThreadId.make(`child:${runId}`),
              nativeTaskRef: null,
              prompt: "Review",
              title: null,
              model: null,
              status,
              result: null,
              startedAt: now,
              completedAt: status === "completed" ? now : null,
              updatedAt: now,
            },
          });
        };
        yield* task(cut, "running");
        yield* task(unrelated, "running");

        const input = { projectId, threadId, runId: continued, timeoutMs: 1_000 };
        expect((yield* service.waitForThread(input)).timedOut).toBe(false);
        const wait = service.waitForThread({ ...input, untilDelegatedWorkSettled: true });
        const fiber = yield* wait.pipe(Effect.forkChild);
        yield* Effect.raceFirst(Deferred.await(subscribed), Fiber.await(fiber));
        yield* TestClock.adjust("1 second");
        const held = yield* Fiber.join(fiber);
        expect(held).toMatchObject({ timedOut: true, run: { id: continued } });
        expect(held.resultRun).toBeUndefined();

        yield* task(cut, "completed");
        expect(yield* wait).toMatchObject({ timedOut: false, resultRun: { id: continued } });
      }),
    ),
);
