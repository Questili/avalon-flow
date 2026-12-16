import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { firstPaintMedian } from "./kin-bench/stats.ts";
import {
  evaluateFirstContent,
  checkFirstContentBudget,
  formatFirstContentTable,
  readFirstContentBudgetConfig,
  type FirstContentBudgetConfig,
} from "./kin-first-content-budget.ts";

layer(NodeServices.layer)("kin-first-content-budget", (it) => {
  it.effect(
    "rejects incomplete paint runs and checks measured medians against the committed budget",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const config = yield* readFirstContentBudgetConfig(
          path.join(import.meta.dirname, "kin-first-content-budget.json"),
        );
        const measure = (values: ReadonlyArray<number | null>) =>
          firstPaintMedian("chats-cold", values, config.runsPerExecution);
        for (const values of [
          [null, null, null, null, null],
          [null, null, null, 2900, 3300],
          [75, 91, 93, 99, null],
        ])
          expect(() => measure(values)).toThrow(/Incomplete.*chats-cold.*fcpMs/);
        for (const [values, ms, over] of [
          [[75, 91, 93, 99, 101], 93, false],
          [[2900, 3100, 2800, 3200, 3500], 3100, true],
        ] as const) {
          const key = "chats-cold.fcpMs";
          const rows = yield* evaluateFirstContent(
            { "chats-cold": { fcpMs: measure(values) } },
            { [key]: config.web.metrics[key]! },
          );
          expect(rows[0]).toMatchObject({ measuredMs: ms, exceeded: over });
        }
      }),
  );
  it.effect("passes within budget and fails with a formatted table when exceeded", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "kin-first-content-" });
        const summaryPath = path.join(tmp, "summary.json");
        yield* fs.writeFileString(
          summaryPath,
          JSON.stringify({
            "chats-cold": { fcpMs: 32.4, visibleMs: 910.2 },
            "tasks-cold": { fcpMs: 29.8, visibleMs: 880.5 },
          }),
        );

        const passingConfig: FirstContentBudgetConfig = {
          measuredCommit: "test",
          runsPerExecution: 5,
          seed: "lifecycle",
          throttle: false,
          marginNote: "3x median",
          ciScheduleNote: "nightly",
          web: {
            enforcedInCi: true,
            ciJob: ".github/workflows/kin.yml#first-content-budget",
            metrics: {
              "chats-cold.fcpMs": { description: "Chats FCP", measuredMedianMs: 30, budgetMs: 500 },
              "chats-cold.visibleMs": {
                description: "Chats first content",
                measuredMedianMs: 900,
                budgetMs: 3000,
              },
              "tasks-cold.fcpMs": { description: "Tasks FCP", measuredMedianMs: 30, budgetMs: 500 },
              "tasks-cold.visibleMs": {
                description: "Tasks first content",
                measuredMedianMs: 880,
                budgetMs: 3000,
              },
            },
          },
          phone: {
            enforcedInCi: false,
            ciNote: "No simulator in CI",
            measureCommand: "vp run mobile:metrics run --build release",
            recordMetric: "home-rows-loaded",
          },
        };
        const passPath = path.join(tmp, "pass.json");
        yield* fs.writeFileString(passPath, JSON.stringify(passingConfig));

        const passed = yield* checkFirstContentBudget({ summaryPath, budgetPath: passPath });
        expect(passed.failed).toEqual([]);

        const tightConfig: FirstContentBudgetConfig = {
          ...passingConfig,
          web: {
            ...passingConfig.web,
            metrics: {
              ...passingConfig.web.metrics,
              "chats-cold.visibleMs": {
                description: "Chats first content",
                measuredMedianMs: 900,
                budgetMs: 500,
              },
            },
          },
        };
        const failPath = path.join(tmp, "fail.json");
        yield* fs.writeFileString(failPath, JSON.stringify(tightConfig));

        const failed = yield* checkFirstContentBudget({ summaryPath, budgetPath: failPath });
        expect(failed.failed.map((row) => row.path)).toEqual(["chats-cold.visibleMs"]);
        const table = formatFirstContentTable(failed.rows);
        expect(table).toContain("path");
        expect(table).toContain("measured");
        expect(table).toContain("budget");
        expect(table).toContain("difference");
        expect(table).toContain("chats-cold.visibleMs");
        expect(table).toContain("FAIL");
      }),
    ),
  );

  it.effect(
    "commits a valid scripts/kin-first-content-budget.json whose budgets allow at least measured ms",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const budgetFile = path.join(import.meta.dirname, "kin-first-content-budget.json");
        const config = yield* readFirstContentBudgetConfig(budgetFile);

        expect(Object.keys(config.web.metrics).length).toBeGreaterThanOrEqual(2);
        for (const [key, entry] of Object.entries(config.web.metrics)) {
          expect(entry.budgetMs, key).toBeGreaterThanOrEqual(entry.measuredMedianMs);
        }
      }),
  );
});
