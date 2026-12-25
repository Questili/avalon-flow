#!/usr/bin/env node
// Reads a summary.json produced by a startup measurement run and fails when any cold-load
// time-to-first-content metric exceeds its budget in scripts/avalon-first-content-budget.json.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";

const MetricBudgetSchema = Schema.Struct({
  description: Schema.String,
  measuredMedianMs: Schema.Number,
  budgetMs: Schema.Number,
});

export const FirstContentBudgetConfigSchema = Schema.Struct({
  measuredCommit: Schema.String,
  runsPerExecution: Schema.Number,
  seed: Schema.String,
  throttle: Schema.Boolean,
  marginNote: Schema.String,
  ciScheduleNote: Schema.String,
  web: Schema.Struct({
    enforcedInCi: Schema.Boolean,
    ciJob: Schema.NullOr(Schema.String),
    metrics: Schema.Record(Schema.String, MetricBudgetSchema),
  }),
  phone: Schema.Struct({
    enforcedInCi: Schema.Boolean,
    ciNote: Schema.String,
    measureCommand: Schema.String,
    recordMetric: Schema.String,
  }),
});
export type FirstContentBudgetConfig = typeof FirstContentBudgetConfigSchema.Type;

const StartupSummarySchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Number),
);
export type StartupSummary = typeof StartupSummarySchema.Type;

export class FirstContentBudgetError extends Schema.TaggedError<FirstContentBudgetError>()(
  "FirstContentBudgetError",
  {
    message: Schema.String,
  },
) {}

export interface FirstContentRow {
  readonly path: string;
  readonly measuredMs: number;
  readonly budgetMs: number;
  readonly diffMs: number;
  readonly exceeded: boolean;
}

const decodeBudgetConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(FirstContentBudgetConfigSchema),
);
const decodeStartupSummary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(StartupSummarySchema),
);

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("..", import.meta.url))),
);

export function evaluateFirstContent(
  summary: StartupSummary,
  budgets: Readonly<Record<string, { readonly budgetMs: number }>>,
): Effect.Effect<ReadonlyArray<FirstContentRow>, FirstContentBudgetError> {
  const rows: Array<FirstContentRow> = [];
  for (const [metricPath, target] of Object.entries(budgets)) {
    const dot = metricPath.indexOf(".");
    if (dot <= 0 || dot === metricPath.length - 1) {
      return Effect.fail(
        new FirstContentBudgetError({
          message: `Invalid metric key '${metricPath}': expected '<screen-mode>.<metric>'.`,
        }),
      );
    }
    const groupKey = metricPath.slice(0, dot);
    const fieldKey = metricPath.slice(dot + 1);
    const value = summary[groupKey]?.[fieldKey];
    if (value === undefined || !Number.isFinite(value)) {
      return Effect.fail(
        new FirstContentBudgetError({
          message: `Startup summary is missing numeric metric '${metricPath}'.`,
        }),
      );
    }
    const measuredMs = Math.round(value);
    const diffMs = measuredMs - target.budgetMs;
    rows.push({
      path: metricPath,
      measuredMs,
      budgetMs: target.budgetMs,
      diffMs,
      exceeded: measuredMs > target.budgetMs,
    });
  }
  return Effect.succeed(rows);
}

export function formatFirstContentTable(rows: ReadonlyArray<FirstContentRow>): string {
  const header = ["path", "measured", "budget", "difference", "status"] as const;
  const formatted = rows.map((row) => [
    row.path,
    `${row.measuredMs} ms`,
    `${row.budgetMs} ms`,
    `${row.diffMs >= 0 ? "+" : ""}${row.diffMs} ms`,
    row.exceeded ? "FAIL" : "OK",
  ]);
  const widths = header.map((col, idx) =>
    Math.max(col.length, ...formatted.map((cells) => cells[idx]!.length)),
  );
  const padRow = (cells: ReadonlyArray<string>) =>
    cells
      .map((cell, idx) =>
        idx === 0 || idx === 4 ? cell.padEnd(widths[idx]!) : cell.padStart(widths[idx]!),
      )
      .join("  ");
  const rule = widths.map((width) => "-".repeat(width)).join("  ");
  return [padRow(header), rule, ...formatted.map(padRow)].join("\n");
}

export const readFirstContentBudgetConfig = Effect.fn("avalonFirstContentBudget.readConfig")(
  function* (budgetPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(budgetPath).pipe(
      Effect.mapError(
        (cause) =>
          new FirstContentBudgetError({
            message: `Failed to read budget file ${budgetPath}: ${String(cause)}`,
          }),
      ),
    );
    return yield* decodeBudgetConfig(raw).pipe(
      Effect.mapError(
        (cause) =>
          new FirstContentBudgetError({
            message: `Failed to parse budget file ${budgetPath}: ${String(cause)}`,
          }),
      ),
    );
  },
);

export const checkFirstContentBudget = Effect.fn("avalonFirstContentBudget.check")(
  function* (input: { readonly summaryPath: string; readonly budgetPath: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* readFirstContentBudgetConfig(path.resolve(input.budgetPath));
    const resolvedSummary = path.resolve(input.summaryPath);
    const rawSummary = yield* fs.readFileString(resolvedSummary).pipe(
      Effect.mapError(
        (cause) =>
          new FirstContentBudgetError({
            message: `Failed to read startup summary at ${resolvedSummary}: ${String(cause)}`,
          }),
      ),
    );
    const summary = yield* decodeStartupSummary(rawSummary).pipe(
      Effect.mapError(
        (cause) =>
          new FirstContentBudgetError({
            message: `Failed to parse startup summary at ${resolvedSummary}: ${String(cause)}`,
          }),
      ),
    );
    const rows = yield* evaluateFirstContent(summary, config.web.metrics);
    const failed = rows.filter((row) => row.exceeded);
    return { config, rows, failed };
  },
);

export const avalonFirstContentBudgetCommand = Command.make(
  "avalon-first-content-budget",
  {
    summary: Flag.String("summary").pipe(
      Flag.withDescription("Path to summary.json written by a startup measurement run."),
    ),
    budget: Flag.String("budget").pipe(
      Flag.withDescription("Path to the first-content budget JSON file."),
      Flag.optional,
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* RepoRoot;
      const budgetPath = Option.getOrElse(input.budget, () =>
        path.join(root, "scripts/avalon-first-content-budget.json"),
      );
      const { rows, failed } = yield* checkFirstContentBudget({
        summaryPath: input.summary,
        budgetPath,
      });
      const table = formatFirstContentTable(rows);
      if (failed.length > 0) {
        yield* Console.error("First-content budget exceeded:\n");
        yield* Console.error(table);
        yield* Effect.sync(() => {
          process.exitCode = 1;
        });
        return;
      }
      yield* Console.log(table);
    }).pipe(
      Effect.catch((error) =>
        Console.error(error.message).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
      ),
    ),
).pipe(
  Command.withDescription(
    "Check web cold-load time-to-first-content medians from a startup measurement run against scripts/avalon-first-content-budget.json.",
  ),
);

if (import.meta.main) {
  Command.run(avalonFirstContentBudgetCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}

const percentile = (values: ReadonlyArray<number>, p: number) => {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (rank - low);
};

export const firstPaintMedian = (
  group: string,
  paints: ReadonlyArray<number | null>,
  runs: number,
) => {
  const measured = paints.filter(
    (paint): paint is number => paint !== null && Number.isFinite(paint),
  );
  if (!measured.length || measured.length !== runs || paints.length !== runs)
    throw new Error(
      `Incomplete startup measurement: ${group}.fcpMs recorded ${measured.length} of ${runs} paints`,
    );
  return percentile(measured, 50);
};
