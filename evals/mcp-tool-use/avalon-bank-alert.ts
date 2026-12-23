import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  bankAlertRequest,
  replySchema,
} from "../../apps/server/src/avalon/work/statements/BankAlertReader.ts";
import { makeSmallModel } from "../../apps/server/src/avalon/reader/smallModel.ts";
import { TextGeneration } from "../../apps/server/src/textGeneration/TextGeneration.ts";

// node mcp-tool-use/avalon-bank-alert.ts --config <first-reader config> --out <file>
const [transaction, other] = replySchema.members;
const decodeCase = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      source: Schema.String,
      subject: Schema.String,
      text: Schema.String,
      expect: Schema.Union([
        transaction.mapFields(({ kind, direction, status }) => ({ kind, direction, status })),
        other,
      ]),
    }),
  ),
  { onExcessProperty: "error" },
);
const encodeResults = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const command = Command.make(
  "avalon-bank-alert",
  {
    dryRun: Flag.Boolean("dry-run"),
    config: Flag.String("config").pipe(Flag.optional),
    out: Flag.String("out").pipe(Flag.optional),
  },
  Effect.fn("AvalonBankAlertEval.run")(function* ({ dryRun, config, out }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const data = yield* fs.readFileString(
      path.join(import.meta.dirname, "avalon-bank-alert-cases.ndjson"),
    );
    const cases = yield* Effect.forEach(data.trim().split(/\r?\n/), (line) => decodeCase(line));
    if (dryRun) {
      for (const { subject, text } of cases) yield* bankAlertRequest(subject, text).data;
      return yield* Console.log(
        `${cases.length} cases; ${cases.length * 3} model calls in a live run.`,
      );
    }
    if (Option.isNone(config) || Option.isNone(out))
      return yield* Effect.fail("Use --dry-run or --config <file> --out <file>.");
    const { makeEvalModel } = yield* Effect.promise(
      () => import("./avalon-first-reader-adapter.ts"),
    );
    const { generation, modelSelection } = yield* makeEvalModel(
      yield* fs.readFileString(config.value),
    );
    const ask = yield* makeSmallModel.pipe(Effect.provideService(TextGeneration, generation));
    const results = [];
    for (const { id, subject, text, expect } of cases) {
      let passes = 0;
      for (let sample = 1; sample <= 3; sample++) {
        const reply = yield* ask({
          ...bankAlertRequest(subject, text),
          modelSelection: Effect.succeed(modelSelection),
        }).pipe(
          Effect.timeout("90 seconds"),
          Effect.orElseSucceed(() => null),
        );
        const pass =
          expect.kind === "transaction"
            ? reply?.kind === "transaction" &&
              reply.direction === expect.direction &&
              reply.status === expect.status
            : reply?.kind === expect.kind;
        if (pass) passes++;
        results.push({ id, sample, pass, reply });
      }
      if (passes < 2) process.exitCode = 1;
    }
    yield* fs.writeFileString(out.value, (yield* encodeResults(results)) + "\n");
  }),
);

if (import.meta.main)
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
