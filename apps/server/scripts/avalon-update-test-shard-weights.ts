// Refresh from Test Server CI logs (ubuntu-24.04), not local timings. From the repo root:
// node apps/server/scripts/avalon-update-test-shard-weights.ts [--keep-missing] Test_Server_*.txt
// --keep-missing keeps the weight of a file the logs never ran: only when CI's cache timed just
// the files a change re-priced. Uncached Vitest JSON reports (.json) work too, never mixed with logs.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { executedFileSeconds, shardWeights } from "../../../scripts/lib/avalon-shard-timings.ts";
import { shardedTestFiles } from "../../../scripts/lib/sharded-tests.ts";

const decodeReport = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      testResults: Schema.NonEmptyArray(
        Schema.Struct({ name: Schema.String, startTime: Schema.Finite, endTime: Schema.Finite }),
      ),
    }),
  ),
);

const Weights = Schema.Record(Schema.String, Schema.Finite);
const encodeWeights = Schema.encodeEffect(Schema.fromJsonString(Weights, { space: 2 }));
const decodeWeights = Schema.decodeUnknownEffect(Schema.fromJsonString(Weights));

class InvalidShardTimings extends Schema.TaggedError<
  InvalidShardTimings,
  { readonly brand: unique symbol }
>()("InvalidShardTimings", { message: Schema.String }) {}

const command = Command.make(
  "avalon-update-test-shard-weights",
  {
    inputs: Argument.String("inputs").pipe(Argument.atLeast(1)),
    keepMissing: Flag.Boolean("keep-missing").pipe(
      Flag.withDescription("Keep the current weight of a file the logs never ran."),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("avalonUpdateTestShardWeights")(function* ({ inputs, keepMissing }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const serverDir = yield* path
      .fromFileUrl(new URL("..", import.meta.url))
      .pipe(Effect.flatMap(fs.realPath));
    const discovered = yield* Effect.tryPromise({
      try: () => shardedTestFiles(serverDir, "1/1"),
      catch: (cause) =>
        new InvalidShardTimings({ message: `Could not discover server tests: ${String(cause)}` }),
    });
    const keys = new Set(
      discovered.map((file) => path.relative(serverDir, file).replaceAll("\\", "/")),
    );
    const jsonInput = inputs[0]?.endsWith(".json");
    if (!inputs.every((file) => file.endsWith(jsonInput ? ".json" : ".txt"))) {
      return yield* new InvalidShardTimings({
        message: "Pass only .txt CI logs or only uncached .json Vitest reports.",
      });
    }
    const samples = new Map<string, number[]>();
    const record = (key: string, seconds: number) => {
      if (!keys.has(key) || !Number.isFinite(seconds) || seconds <= 0) return;
      const prior = samples.get(key);
      if (prior) prior.push(seconds);
      else samples.set(key, [seconds]);
    };
    for (const input of new Set(inputs.map((file) => path.resolve(file)))) {
      const contents = yield* fs.readFileString(input);
      if (jsonInput) {
        const report = yield* decodeReport(contents);
        for (const { name, startTime, endTime } of report.testResults) {
          const normalized = name.replaceAll("\\", "/");
          const marker = "apps/server/";
          const key = normalized.includes(marker)
            ? normalized.slice(normalized.lastIndexOf(marker) + marker.length)
            : normalized;
          record(key, (endTime - startTime) / 1000);
        }
      } else {
        for (const [key, seconds] of executedFileSeconds(contents)) record(key, seconds);
      }
    }
    const weightsPath = path.join(serverDir, "src/testUtils/avalonShardWeights.json");
    const kept = keepMissing
      ? yield* decodeWeights(yield* fs.readFileString(weightsPath))
      : undefined;
    const { weights, fromLogs, fromKept, missing } = shardWeights(keys, samples, kept);
    if (keys.size === 0 || missing.length > 0) {
      return yield* new InvalidShardTimings({
        message:
          `Measured ${samples.size}/${keys.size} server test files; weights unchanged.` +
          (missing.length === 0 ? "" : ` Missing:\n${missing.join("\n")}`),
      });
    }
    const json = yield* encodeWeights(weights);
    yield* fs.writeFileString(weightsPath, `${json}\n`);
    yield* Console.log(
      `Recorded ${fromLogs} server test shard weights from ${[...samples.values()].reduce((sum, values) => sum + values.length, 0)} executed-file samples; kept ${fromKept} current weights.`,
    );
  }),
).pipe(Command.withDescription("Refresh server shard weights from GitHub CI timings."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
