import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { openCheckpoint, runCheckpointed } from "./avalon-checkpoint.ts";
import type { RunManifest } from "./gate.ts";
import type { McpToolUseCase } from "./run.ts";

const manifest: RunManifest = {
  commit: "abc123",
  model: "claude-sonnet-5-6",
  effort: "high",
  harness: "claude",
  shellModel: "claude-haiku-5-5",
  maxSteps: 0,
  userInstructions: "drop",
  template: "template",
  grader: "grader",
  text: "text",
  samples: 2,
  topUp: 4,
  cases: { sample: { case: "case", request: "request" } },
};
const inputs = { manifest, baseline: "none", adaptive: true, stopEarly: false, budget: 0 };
const usage = { input: 10, output: 2, cacheWrite: 0, cacheRead: 0 };
const row = {
  id: "sample",
  kind: "control" as const,
  pattern: "control",
  role: "top",
  pass: true,
  usage,
  shellUsage: usage,
};

it.effect("recovers concurrent traces after a torn write and refuses unsafe resumes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* fs.makeTempDirectoryScoped();
    const file = `${out}/results.jsonl`;
    const traces = ["₹12,450", "second"].map((text) => ({ ...row, text }));
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { append } = yield* openCheckpoint(out, inputs, false);
        yield* Effect.forEach(traces, append, { concurrency: "unbounded" });
      }),
    );
    const saved = yield* fs.readFileString(file);
    assert.sameMembers(
      saved.trim().split("\n"),
      traces.map((trace) => JSON.stringify(trace)),
    );
    yield* fs.writeFileString(file, '{"id":"sam', { flag: "a" });
    assert.isTrue(
      yield* Effect.isFailure(
        Effect.sandbox(openCheckpoint(out, { ...inputs, baseline: "changed" }, true)),
      ),
    );
    assert.isTrue(yield* Effect.isFailure(Effect.sandbox(openCheckpoint(out, inputs, false))));
    const resumed = yield* openCheckpoint(out, inputs, true);
    assert.deepStrictEqual(resumed.rows, [row, row]);
    assert.strictEqual(yield* fs.readFileString(file), saved);
    yield* resumed.append({ ...row, pass: false });
    assert.strictEqual((yield* fs.readFileString(file)).split("\n").length, 4);
    yield* fs.writeFileString(file, "bad interior row\n" + saved, { flag: "a" });
    const damaged = yield* fs.readFileString(file);
    assert.isTrue(yield* Effect.isFailure(openCheckpoint(out, inputs, true)));
    assert.strictEqual(yield* fs.readFileString(file), damaged);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each(["unknown", "abc123-dirty"])("refuses even a matching %s checkpoint", (commit) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* fs.makeTempDirectoryScoped();
    const unsafe = { ...inputs, manifest: { ...manifest, commit } };
    yield* openCheckpoint(out, unsafe, false);
    assert.isTrue(yield* Effect.isFailure(Effect.sandbox(openCheckpoint(out, unsafe, true))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("retries errors, not graded failures, and finishes the split batch only once", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* fs.makeTempDirectoryScoped();
    const testCase: McpToolUseCase = {
      id: row.id,
      area: "test",
      kind: row.kind,
      pattern: row.pattern,
      experience: "test",
      setup: { role: "top" },
      prompt: "test",
      expect: {},
    };
    const run = (resume: boolean, sample: () => typeof row | (typeof row & { error: string })) =>
      Effect.scoped(
        runCheckpointed(
          {
            out,
            manifest,
            selected: [testCase],
            previous: [],
            passedBefore: () => false,
            flags: { resume, concurrency: 1, samples: 2, "top-up": 4, "stop-on-regression": false },
          },
          () => Effect.sync(sample),
        ),
      );
    let calls = 0;
    yield* run(false, () =>
      ++calls === 1 ? { ...row, pass: false } : { ...row, pass: false, error: "API unavailable" },
    );
    yield* fs.writeFileString(`${out}/run.json`, JSON.stringify(manifest));
    const resumed = yield* run(true, () => {
      calls++;
      return row;
    });
    assert.strictEqual(calls, 5);
    assert.strictEqual(resumed.rows.length, 4);
    assert.strictEqual(resumed.rows.filter((r) => !r.pass).length, 1);
    assert.isFalse(yield* fs.exists(`${out}/run.json`));
    const saved = yield* fs.readFileString(`${out}/results.jsonl`);
    assert.notInclude(saved, "API unavailable");
    assert.lengthOf(saved.trim().split("\n"), 4);
    const archive = (yield* fs.readDirectory(out)).find((name) => name.startsWith("errors-"));
    assert.include(yield* fs.readFileString(`${out}/${archive}`), "API unavailable");
    yield* run(true, () => {
      calls++;
      return row;
    });
    assert.strictEqual(calls, 5);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
