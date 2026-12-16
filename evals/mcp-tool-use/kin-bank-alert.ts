// oxlint-disable-next-line effecttsgo/node-builtin-import -- CLI fixtures and output are outside the reader runtime.
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  bankAlertRequest,
  replySchema,
} from "../../apps/server/src/kin/work/statements/BankAlertReader.ts";
import { makeSmallModel } from "../../apps/server/src/kin/reader/smallModel.ts";
import { TextGeneration } from "../../apps/server/src/textGeneration/TextGeneration.ts";

// node mcp-tool-use/kin-bank-alert.ts --config <first-reader config> --out <file>
const { values } = NodeUtil.parseArgs({
  options: { config: { type: "string" }, out: { type: "string" }, "dry-run": { type: "boolean" } },
});
const [transaction, other] = replySchema.members;
const decodeCase = Schema.decodeUnknownSync(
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
const cases = NodeFS.readFileSync(new URL("./kin-bank-alert-cases.ndjson", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => decodeCase(line));

const run = Effect.fn("KinBankAlertEval.run")(function* (config: string) {
  const { makeEvalModel } = yield* Effect.promise(() => import("./kin-first-reader-adapter.ts"));
  const { generation, modelSelection } = yield* makeEvalModel(config);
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
  return results;
}, Effect.provide(NodeServices.layer));

if (values["dry-run"]) {
  for (const { subject, text } of cases)
    await Effect.runPromise(bankAlertRequest(subject, text).data);
  process.stdout.write(`${cases.length} cases; ${cases.length * 3} model calls in a live run.\n`);
} else {
  if (!values.config || !values.out)
    throw new Error("Use --dry-run or --config <file> --out <file>.");
  const results = await Effect.runPromise(run(NodeFS.readFileSync(values.config, "utf8")));
  NodeFS.writeFileSync(values.out, JSON.stringify(results, null, 2) + "\n");
}
