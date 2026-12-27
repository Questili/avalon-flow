import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Gate from "./gate.ts";
import * as Margin from "./margin.ts";
import type { McpToolUseCase, RunFlags } from "./run.ts";

export const CaseKind = Schema.Literals(["bad", "guard", "control"]);
// Keep only what the summary and adaptive sampler need; full traces live in results.jsonl.
const tokenUsage = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  cacheWrite: Schema.Number,
  cacheRead: Schema.Number,
});
const ResultRow = Schema.Struct({
  id: Schema.String,
  kind: CaseKind,
  pattern: Schema.String,
  role: Schema.String,
  pass: Schema.Boolean,
  withinMargin: Schema.optionalKey(Schema.Boolean),
  stopReason: Schema.optionalKey(Schema.String),
  modelCalls: Schema.optionalKey(Schema.Number),
  noopCalls: Schema.optionalKey(Schema.Number),
  error: Schema.optionalKey(Schema.String),
  usage: tokenUsage,
  shellUsage: tokenUsage,
  latencyMs: Schema.optionalKey(Schema.Number),
  unmocked: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ResultRow = typeof ResultRow.Type;

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeResult = Schema.decodeEffect(Schema.fromJsonString(ResultRow));
const summaryRow = Schema.decodeEffect(ResultRow);
const encoder = new TextEncoder();

type RunInputs = {
  readonly manifest: Pick<Gate.RunManifest, "commit" | "cases" | "samples" | "topUp">;
  readonly baseline: string;
  readonly adaptive: boolean;
  readonly stopEarly: boolean;
  readonly budget: number;
};

// A retry replaces only API errors, never graded failures. Rebuild beside the original and
// rename only after every complete row validates, so even an interrupted repair is resumable.
const recover = Effect.fn("evaluateMcpToolUse.recover")(function* (
  out: string,
  results: string,
  { manifest }: RunInputs,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ directory: out });
  const clean = path.join(dir, "results.jsonl");
  const rows: ResultRow[] = [];
  const counts = new Map<string, number>();
  let errors = 0;
  let tail = "";
  yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(clean, { flag: "wx" });
      const failed = yield* fs.open(path.join(dir, "errors.jsonl"), { flag: "wx" });
      const keep = Effect.fn("evaluateMcpToolUse.keep")(function* (row: ResultRow, line: string) {
        const count = (counts.get(row.id) ?? 0) + 1;
        if (!Object.hasOwn(manifest.cases, row.id) || count > manifest.topUp)
          return yield* Effect.die(new Error(`Invalid checkpoint for ${row.id}.`));
        counts.set(row.id, count);
        if (row.error !== undefined) {
          errors++;
          yield* failed.writeAll(encoder.encode(line + "\n"));
        } else {
          rows.push(row);
          yield* file.writeAll(encoder.encode(line + "\n"));
        }
      });
      yield* fs.stream(results).pipe(
        Stream.decodeText,
        Stream.runForEach((chunk) =>
          Effect.gen(function* () {
            const lines = (tail + chunk).split("\n");
            tail = lines.pop()!;
            for (const line of lines) yield* keep(yield* decodeResult(line), line);
          }),
        ),
      );
      // Only a torn final line can be discarded. A complete row may just lack its newline.
      if (tail) {
        const last = yield* Effect.option(decodeResult(tail));
        if (Option.isSome(last)) yield* keep(last.value, tail);
      }
      yield* file.sync;
      if (errors) yield* failed.sync;
    }),
  );
  if (errors || tail) {
    // The comparison gate must not see a finished run while its samples are being replaced.
    yield* fs.remove(path.join(out, "run.json"), { force: true });
    if (errors) {
      const archive = path.join(out, `errors-${path.basename(dir)}.jsonl`);
      yield* fs.rename(path.join(dir, "errors.jsonl"), archive);
      yield* Effect.log(
        `Retrying ${errors} errored samples; previous attempts saved to ${archive}.`,
      );
    }
    yield* fs.rename(clean, results);
  }
  return rows;
});

export const openCheckpoint = Effect.fn("evaluateMcpToolUse.openCheckpoint")(function* (
  out: string,
  inputs: RunInputs,
  resume: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const checkpoint = path.join(out, "checkpoint.json");
  const results = path.join(out, "results.jsonl");
  const identity = yield* encodeJson(inputs);
  if (resume) {
    const { commit } = inputs.manifest;
    if (commit === "unknown" || commit.endsWith("-dirty"))
      return yield* Effect.die(new Error("Cannot resume without a clean, known commit."));
    if ((yield* fs.readFileString(checkpoint)) !== identity)
      return yield* Effect.die(
        new Error("Cannot resume: run inputs changed. Use a new --out directory."),
      );
  } else {
    yield* fs.makeDirectory(out, { recursive: true });
    if (yield* fs.exists(results))
      return yield* Effect.die(
        new Error("Results already exist. Pass --resume or use a new --out directory."),
      );
    yield* fs.writeFileString(checkpoint, identity, { flag: "wx" });
    yield* fs.writeFileString(results, "", { flag: "wx" });
  }
  const rows = resume ? yield* recover(out, results, inputs) : [];
  const file = yield* fs.open(results, { flag: "a" });
  const writer = yield* Semaphore.make(1);
  const append = Effect.fn("evaluateMcpToolUse.append")(
    function* (row: ResultRow) {
      const line = yield* encodeJson(row);
      yield* file.writeAll(encoder.encode(line + "\n"));
      yield* file.sync;
      const summary = yield* summaryRow(row);
      rows.push(summary);
      return summary;
    },
    writer.withPermits(1),
    Effect.uninterruptible,
  );
  return { rows, append };
});

export const runCheckpointed = Effect.fn("evaluateMcpToolUse.runCheckpointed")(function* <R>(
  options: {
    readonly out: string;
    readonly manifest: Gate.RunManifest;
    readonly flags: Pick<
      RunFlags,
      "concurrency" | "resume" | "stop-on-regression" | "regression-budget" | "samples" | "top-up"
    >;
    readonly selected: ReadonlyArray<McpToolUseCase>;
    readonly previous: ReadonlyArray<{
      readonly id: string;
      readonly pass: boolean;
      readonly error?: string | undefined;
    }>;
    readonly passedBefore: (id: string) => boolean;
  },
  sample: (testCase: McpToolUseCase) => Effect.Effect<ResultRow, never, R>,
) {
  const { out, manifest, flags, selected, previous, passedBefore } = options;
  const topUp = flags["top-up"];
  const stopEarly = flags["stop-on-regression"];
  const budget = flags["regression-budget"] ?? 0;
  const baselineTallies = Gate.tallies(previous);
  const { rows, append } = yield* openCheckpoint(
    out,
    {
      manifest,
      baseline: Gate.hash(yield* encodeJson(previous)),
      adaptive: topUp !== undefined,
      stopEarly,
      budget,
    },
    flags.resume,
  );
  const saved = Map.groupBy(rows, (row) => row.id);
  const runOne = (testCase: McpToolUseCase) =>
    sample(testCase).pipe(
      Effect.flatMap(append),
      Effect.tap((row) =>
        Effect.log(
          `${row.id}: ${row.error !== undefined ? "ERROR" : Margin.STATE_LABEL[Margin.rowState(row)]}`,
        ),
      ),
    );
  // Without --samples or --top-up, a case whose 2 samples disagree gets a 3rd to settle it.
  const runCase = Effect.fn("evaluateMcpToolUse.runCase")(function* (testCase: McpToolUseCase) {
    const prior = saved.get(testCase.id) ?? [];
    const runMany = (count: number) =>
      Effect.forEach(
        Array.from({ length: count }, () => testCase),
        runOne,
        { concurrency: "unbounded" },
      );
    const first = [
      ...prior.slice(0, manifest.samples),
      ...(yield* runMany(Math.max(0, manifest.samples - prior.length))),
    ];
    const more =
      topUp !== undefined
        ? Gate.needsTopUp(Gate.tally(first), baselineTallies.get(testCase.id))
        : flags.samples === undefined && new Set(first.map((row) => row.pass)).size > 1;
    if (!more && prior.length <= manifest.samples) return first;
    const rest = prior.slice(manifest.samples);
    return [...first, ...rest, ...(yield* runMany(manifest.topUp - first.length - rest.length))];
  });
  // --stop-on-regression runs cases that passed in the baseline first and stops once more than
  // --regression-budget of them fail, so a copy change that breaks passing cases fails fast.
  // A budget lets a quirky model miss a case or two without ending the run.
  const ordered = stopEarly
    ? selected.toSorted((a, b) => Number(passedBefore(b.id)) - Number(passedBefore(a.id)))
    : selected;
  const regressions: Array<string> = [];
  yield* Effect.forEach(
    ordered,
    (testCase) =>
      runCase(testCase).pipe(
        Effect.flatMap((caseRows) => {
          // A case whose samples all errored has no rate, so it is no regression either.
          // Moving from pass to pass within margin is no regression; failing is.
          if (
            !stopEarly ||
            !passedBefore(testCase.id) ||
            Margin.rowsState(caseRows, testCase.margin) !== "fail"
          ) {
            return Effect.void;
          }
          regressions.push(testCase.id);
          return regressions.length > budget ? Effect.fail(testCase.id) : Effect.void;
        }),
      ),
    { concurrency: flags.concurrency, discard: true },
  ).pipe(
    Effect.catchIf(
      (error) => typeof error === "string",
      () => Effect.void,
    ),
  );
  return { rows, regressions, budget };
});
