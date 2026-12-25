import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { AvalonPresence } from "../reply/AvalonPresence.ts";
import { AvalonReplyBridge } from "../reply/AvalonReplyBridge.ts";
import { layer, setup, threadId } from "../reply/AvalonReplyBridge.testkit.ts";
import { start } from "./helperBatch.ts";
import { journeyTasks } from "./turn/journeys.testkit.ts";

it.effect.each([
  { ending: "failed", label: "1 of 4 helpers done · 3 failed" },
  { ending: "cancelled", label: "1 of 4 helpers done · 2 failed · 1 stopped" },
  { ending: "timed out", label: "1 of 4 helpers done · 2 failed · 1 timed out" },
] as const)(
  "counts only findings and stalls only on unchanged polls (last helper $ending)",
  ({ ending, label }) =>
    Effect.gen(function* () {
      const { bridge, services, owner, chatId, wakeupId, sql } = yield* setup({
        ask: "Check the records.",
      });
      const presence = Context.get(services, AvalonPresence);
      const line = () =>
        presence.lines(owner.orgId, chatId).find((row) => row.wakeupId === wakeupId);
      let summary = "";
      let last: "running" | "waiting" | "failed" | "cancelled" = "running";
      const tasks = journeyTasks(sql);
      tasks.helpers.script = {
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
      };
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
          helpers: ["Docs", "Mail", "Archive", "Files"].map((title) => ({ title, brief: title })),
        },
      ).pipe(
        Effect.provideService(AvalonReplyBridge, bridge),
        Effect.provide(Layer.merge(tasks.layer, Layer.succeedContext(services))),
        Effect.forkScoped,
      );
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
