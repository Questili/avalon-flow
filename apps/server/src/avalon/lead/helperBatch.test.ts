import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import { AvalonPresence } from "../reply/AvalonPresence.ts";
import { AvalonReplyBridge } from "../reply/AvalonReplyBridge.ts";
import {
  base,
  itemEvent,
  layer as bridgeLayer,
  setup,
  threadId,
  tool,
} from "../reply/AvalonReplyBridge.testkit.ts";
import { start } from "./helperBatch.ts";
import { type HelperScript, journeyTasks, offlineCatalog } from "./turn/journeys.testkit.ts";

const layer = offlineCatalog.pipe(Layer.provideMerge(bridgeLayer));

const startBatch = Effect.fn("test.startBatch")(function* (titles: string[], script: HelperScript) {
  const { bridge, services, owner, chatId, wakeupId, sql, fake, runId } = yield* setup({
    ask: "Check the records.",
  });
  const presence = Context.get(services, AvalonPresence);
  const line = () => presence.lines(owner.orgId, chatId).find((row) => row.wakeupId === wakeupId);
  const tasks = journeyTasks(sql);
  tasks.helpers.script = script;
  const batch = yield* start(
    {
      environmentId: EnvironmentId.make("environment"),
      requestNamespace: "lead",
      issuedAt: 0,
      capabilities: new Set(),
      client: undefined,
      thread: {
        threadId,
        providerSessionId: "lead",
        providerInstanceId: ProviderInstanceId.make("test"),
      },
    },
    {
      minutes: 5,
      helpers: titles.map((title) => ({ title, brief: title })),
    },
  ).pipe(
    Effect.provideService(AvalonReplyBridge, bridge),
    Effect.provide(Layer.merge(tasks.layer, Layer.succeedContext(services))),
    Effect.forkScoped,
  );
  return { batch, line, fake, runId };
});

it.effect.each([
  { ending: "failed", label: "1 of 4 helpers done · 3 failed" },
  { ending: "cancelled", label: "1 of 4 helpers done · 2 failed · 1 stopped" },
  { ending: "timed out", label: "1 of 4 helpers done · 2 failed · 1 timed out" },
] as const)(
  "counts only findings and stalls only on unchanged polls (last helper $ending)",
  ({ ending, label }) =>
    Effect.gen(function* () {
      let summary = "";
      let last: "running" | "waiting" | "failed" | "cancelled" = "running";
      const { batch, line } = yield* startBatch(["Docs", "Mail", "Archive", "Files"], {
        failedStart: 3,
        ends: (ordinal) =>
          ordinal === 1
            ? { status: "completed", summary: "The invoice is due Friday." }
            : ordinal === 2
              ? {
                  status: "completed",
                  summary:
                    ending === "failed"
                      ? "No mailbox I can read here."
                      : "I don't have access to that mailbox.",
                }
              : { status: last, summary },
      });
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(line()?.label, "1 of 4 helpers done · 2 failed · 1 running");
      last = "waiting";
      yield* TestClock.adjust("1 minute");
      assert.deepInclude(line(), {
        state: "working",
        label: "1 of 4 helpers done · 2 failed · 1 waiting",
      });
      yield* TestClock.adjust("70 seconds");
      assert.strictEqual(line()?.state, "stalled");
      summary = "Read the first attachment.";
      yield* TestClock.adjust("5 seconds");
      assert.deepInclude(line(), {
        state: "working",
        label: "1 of 4 helpers done · 2 failed · 1 waiting",
      });
      if (ending !== "timed out") last = ending;
      yield* TestClock.adjust(ending === "timed out" ? "105 seconds" : "5 seconds");
      const result = yield* Fiber.join(batch);
      assert.deepInclude(line(), { state: "working", label });
      assert.deepStrictEqual(result.notCovered, ["Mail", "Archive", "Files"]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    summary:
      "I couldn't open the second attachment, but the invoice total is 4,200, due Friday (ops mailbox, 3 Dec).",
    done: true,
  },
  { summary: "**Blocked:** The supplier confirmed delivery for Friday.", done: true },
  { summary: "I can't read the archive.\n\nThe invoice is due Friday.", done: true },
  { summary: "Blocked invoices: INV-12 and INV-19…", done: true },
  { summary: "No access issues found: all five accounts signed in", done: true },
  { summary: "No permission slips are missing", done: true },
  { summary: "Permission denied errors appear 14 times in the log…", done: true },
  { summary: "I'm unable to access that mailbox", done: false },
  { summary: "Unfortunately, I don't have access to that mailbox.", done: false },
  { summary: "**Blocked:** I can't open the mailbox.", done: false },
  { summary: "## Findings\n\nI don't have access to that mailbox.", done: false },
])("recognizes a standalone refusal without losing findings in $summary", ({ summary, done }) =>
  Effect.gen(function* () {
    const { batch, line } = yield* startBatch(["Mail"], {
      ends: () => ({ status: "completed", summary }),
    });
    const result = yield* Fiber.join(batch);
    assert.deepStrictEqual(result.notCovered, done ? [] : ["Mail"]);
    assert.strictEqual(
      line()?.label,
      done ? "1 of 1 helper done" : "0 of 1 helper done · 1 failed",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps the active batch visible through lead tool completions until two minutes of silence",
  () =>
    Effect.gen(function* () {
      let finished = false;
      const { batch, line, fake, runId } = yield* startBatch(["Docs", "Mail"], {
        ends: (ordinal) =>
          ordinal === 1 || finished
            ? { status: "completed", summary: "The invoice is due Friday." }
            : { status: "running", summary: "" },
      });
      const progress = { state: "working", label: "1 of 2 helpers done · 1 running" } as const;
      yield* TestClock.adjust("5 seconds");
      assert.deepInclude(line(), progress);
      yield* Queue.offer(
        fake.live,
        itemEvent({
          ...base("helper", 1, runId),
          type: "subagent",
          subagentId: NodeId.make("node:helper-1"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("test"),
          providerInstanceId: ProviderInstanceId.make("test"),
          childThreadId: ThreadId.make("task:helper-1"),
          prompt: "Docs",
          result: "The invoice is due Friday.",
        }),
      );
      yield* TestClock.adjust("1 second");
      assert.deepInclude(line(), progress);
      yield* Queue.offer(fake.live, itemEvent(tool("parallel", 2, "files_read", runId)));
      yield* TestClock.adjust("119 seconds");
      assert.deepInclude(line(), progress);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(line()?.state, "stalled");
      finished = true;
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(batch);
      assert.strictEqual(line()?.label, "2 of 2 helpers done");
      yield* Queue.offer(fake.live, itemEvent(tool("batch", 3, "avalon_helpers", runId)));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(line()?.state, "thinking");
    }).pipe(Effect.provide(layer)),
);

it.effect("releases the batch label when the helper call is interrupted", () =>
  Effect.gen(function* () {
    const { batch, line, fake, runId } = yield* startBatch(["Mail"], {
      ends: () => ({ status: "running", summary: "" }),
    });
    yield* TestClock.adjust("5 seconds");
    assert.strictEqual(line()?.label, "0 of 1 helper done · 1 running");
    yield* Fiber.interrupt(batch);
    yield* Queue.offer(fake.live, itemEvent(tool("parallel", 2, "files_read", runId)));
    yield* TestClock.adjust("1 second");
    assert.strictEqual(line()?.state, "thinking");
  }).pipe(Effect.provide(layer)),
);
