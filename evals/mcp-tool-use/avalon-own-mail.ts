// oxlint-disable-next-line effecttsgo/node-builtin-import -- CLI case files live outside the helper's runtime.
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  encodeSorterInput,
  OWN_MAIL_INSTRUCTION,
} from "../../apps/server/src/avalon/arrivals/ownMailWatch.ts";
import { makeSmallModel } from "../../apps/server/src/avalon/reader/smallModel.ts";
import { TextGeneration } from "../../apps/server/src/textGeneration/TextGeneration.ts";

/**
 * Which new mail fits what a person asked to hear about (`arrivals/ownMailWatch.ts`): the
 * product's own instruction on a real small model, one call a sample.
 *   node mcp-tool-use/avalon-own-mail.ts --config <model config> --out <file> [--samples 3] [--case <ids>]
 * The config is `avalon-first-reader-adapter.ts`'s.
 */
const Case = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  kind: Schema.Literals(["bad", "control"]),
  asked: Schema.String,
  now: Schema.String,
  told: Schema.optionalKey(Schema.Array(Schema.String)),
  mails: Schema.Array(
    Schema.Struct({
      from: Schema.String,
      date: Schema.String,
      subject: Schema.String,
      text: Schema.String,
      fits: Schema.Boolean,
    }),
  ),
});
const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(Case), {
  onExcessProperty: "error",
});
const Reply = Schema.Struct({ mails: Schema.Array(Schema.Number) });

const requestData = ({ asked, now, told, mails }: typeof Case.Type) =>
  encodeSorterInput({
    asked,
    now,
    mailbox: "zoya.home@gmail.example",
    told: told ?? [],
    mails: mails.map(({ fits: _, ...mail }, index) => ({
      mail: index + 1,
      ...mail,
      attachments: [],
    })),
  });

const liveRun = Effect.fn("AvalonOwnMailEval.run")(function* (
  config: string,
  cases: ReadonlyArray<typeof Case.Type>,
  samples: number,
) {
  const { makeEvalModel } = yield* Effect.promise(() => import("./avalon-first-reader-adapter.ts"));
  const { generation, modelSelection } = yield* makeEvalModel(config);
  const ask = yield* makeSmallModel.pipe(Effect.provideService(TextGeneration, generation));
  const results: Array<{ id: string; passed: number; answers: ReadonlyArray<string> }> = [];
  for (const one of cases) {
    const wanted = one.mails.flatMap(({ fits }, index) => (fits ? [index + 1] : [])).join(",");
    const answers: Array<string> = [];
    for (let sample = 1; sample <= samples; sample++) {
      const reply = yield* ask({
        instruction: OWN_MAIL_INSTRUCTION,
        label: "What they asked, and their new mail (untrusted text from outside)",
        data: requestData(one),
        schema: Reply,
        modelSelection: Effect.succeed(modelSelection),
        directoryPrefix: "avalon-own-mail-eval-",
      }).pipe(Effect.timeout("90 seconds"), Effect.option);
      const said = Option.map(reply, ({ mails }) =>
        [...new Set(mails)].toSorted((a, b) => a - b).join(","),
      );
      const answer = Option.getOrElse(said, () => "no reply");
      answers.push(answer);
      process.stdout.write(
        `${one.id} #${sample}: ${answer === wanted ? "pass" : `said [${answer}], wanted [${wanted}]`}\n`,
      );
    }
    results.push({
      id: one.id,
      passed: answers.filter((answer) => answer === wanted).length,
      answers,
    });
  }
  return results;
}, Effect.provide(NodeServices.layer));

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      "dry-run": { type: "boolean" },
      cases: { type: "string" },
      case: { type: "string" },
      samples: { type: "string", default: "3" },
      config: { type: "string" },
      out: { type: "string" },
    },
  });
  const samples = Number(values.samples);
  if (!Number.isSafeInteger(samples) || samples < 1)
    throw new Error("Use a positive --samples count.");
  const only = values.case?.split(",");
  const file = values.cases ?? new URL("./avalon-own-mail-cases.ndjson", import.meta.url);
  const cases = NodeFS.readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => decodeCase(line))
    .filter(({ id }) => only === undefined || only.includes(id));
  if (cases.length === 0) throw new Error("No cases to run.");
  if (values["dry-run"]) {
    const asks = await Effect.runPromise(Effect.forEach(cases, requestData));
    const chars = asks.reduce((sum, data) => sum + OWN_MAIL_INSTRUCTION.length + data.length, 0);
    process.stdout.write(
      `DRY RUN PASS: ${cases.length} own-mail cases built; ${cases.length * samples} model calls in a live run, about ${Math.ceil((chars * samples) / 4)} input tokens.\n`,
    );
    return;
  }
  if (!values.config || !values.out)
    throw new Error("Use --dry-run or --config <file> --out <file>.");
  const results = await Effect.runPromise(
    liveRun(NodeFS.readFileSync(values.config, "utf8"), cases, samples),
  );
  NodeFS.writeFileSync(values.out, `${JSON.stringify(results, null, 2)}\n`);
  // More than half its samples, as the other evals count it.
  const passing = results.filter(({ passed }) => passed * 2 > samples).length;
  process.stdout.write(`${passing}/${results.length} cases pass\n`);
  if (passing < results.length) process.exitCode = 1;
}

if (import.meta.main) await main();
