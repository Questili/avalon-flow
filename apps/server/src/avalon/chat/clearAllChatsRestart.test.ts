import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { provideDeterministicTestRuntime as provideRuntime } from "../../../testkit/DeterministicRuntime.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as WakeupRunner from "../lead/WakeupRunner.ts";
import {
  harness,
  orgId,
  ownerSays,
  seed,
  seedDirectChats,
  wake,
} from "../lead/WakeupRunner.testkit.ts";
import { runClearInTransaction } from "./clearAllChats.ts";
import * as AttachmentStore from "./AvalonAttachmentStore.ts";

const provideDeterministicTestRuntime: typeof provideRuntime = (effect, options) =>
  provideRuntime(effect.pipe(withWorkLimitsForTest(true)), options);
const layer = Layer.provideMerge(
  AttachmentStore.layer.pipe(
    Layer.provideMerge(DocumentText.layer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-avalon-clear-restart-" }),
    ),
  ),
  Layer.mergeAll(harness(), NodeServices.layer, NodeCrypto.layer),
);

describe("starting again after every chat is cleared", () => {
  it.effect(
    "recovers the org with nothing left running and the lead wakes on a new conversation",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* seedDirectChats;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`UPDATE avalon_leads SET owner_chat_id = 'direct' WHERE org_id = ${orgId}`;
        yield* wake("first");
        const [before] = yield* sql<{
          thread: string;
        }>`SELECT thread_id AS thread FROM avalon_leads`;
        assert.isNotNull(before!.thread);

        // The server stopped mid-turn: the turn still says running, with a message it had claimed
        // and an answer it had sent, and the owner's next message queued behind it.
        for (const id of ["answered", "claimed"])
          yield* queue.enqueue(yield* ownerSays(id, "direct"));
        yield* queue.enqueue(yield* ownerSays("waiting", "direct"));
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, settled_at = NULL`;
        yield* sql`UPDATE avalon_events SET state = 'claimed',
          wakeup_id = (SELECT MAX(wakeup_id) FROM avalon_wakeups WHERE org_id = ${orgId}),
          replied_at = CASE WHEN event_id = 'answered' THEN 1 ELSE NULL END
        WHERE event_id IN ('answered', 'claimed')`;

        const done = yield* runClearInTransaction(orgId, () => Effect.void);
        assert.strictEqual(done.changed["running turns stopped"], 1);
        assert.strictEqual(done.oldAgentConversations, 1);
        assert.deepStrictEqual(
          yield* sql`SELECT event_id AS id, state FROM avalon_events
          WHERE state IN ('queued', 'claimed') ORDER BY event_id`,
          [],
        );
        assert.deepStrictEqual(yield* sql`SELECT thread_id AS thread FROM avalon_leads`, [
          { thread: null },
        ]);

        // Starting again finds nothing to recover, twice over.
        const runner = yield* WakeupRunner.WakeupRunner;
        yield* runner.recover;
        yield* runner.recover;
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM avalon_wakeups WHERE status = 'running'`,
          [{ n: 0 }],
        );

        // The owner's first message after the clear wakes the lead on a conversation of its own.
        yield* wake("after");
        const [after] = yield* sql<{
          thread: string | null;
        }>`SELECT thread_id AS thread FROM avalon_leads`;
        assert.isNotNull(after!.thread);
        assert.notStrictEqual(after!.thread, before!.thread);
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = 'after'`,
          [{ state: "done" }],
        );
        const fresh = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(
          ThreadId.make(after!.thread!),
        );
        assert.isNull(fresh.thread.deletedAt);
        // The old conversation stays in T3 as it was, and no turn reads it again.
        const old = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(
          ThreadId.make(before!.thread),
        );
        assert.isNull(old.thread.deletedAt);
        assert.strictEqual(fresh.runs.length, 1);
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM avalon_wakeups WHERE status = 'running'`,
          [{ n: 0 }],
        );
      }).pipe(Effect.provide(layer), provideDeterministicTestRuntime),
  );
});
