// oxlint-disable-next-line effecttsgo/node-builtin-import -- CLI case files and output live outside the helper's runtime.
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  digestText,
  encodeDigestInput,
  MAIL_DIGEST_INSTRUCTION,
  OWN_MAIL_INSTRUCTION,
  OwnDigestReply,
} from "../../apps/server/src/avalon/arrivals/mailDigest.ts";
import { makeSmallModel } from "../../apps/server/src/avalon/reader/smallModel.ts";
import { TextGeneration } from "../../apps/server/src/textGeneration/TextGeneration.ts";
import {
  DigestCase,
  type DigestSample,
  gradeDigests,
  sampleFailures,
} from "./avalon-mail-digest-grade.ts";

/**
 * The hourly mail digest's helper (`arrivals/mailDigest.ts`): its own instruction and reply
 * schema on a real small model, one call a sample, graded by `avalon-mail-digest-grade.ts`.
 *   node mcp-tool-use/avalon-mail-digest.ts --config <model config> --out <file> [--samples 3]
 * The config is `avalon-first-reader-adapter.ts`'s.
 */
const defaultCases = new URL("./avalon-mail-digest-cases.ndjson", import.meta.url);
const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(DigestCase), {
  onExcessProperty: "error",
});

const DigestReply = Schema.Struct({
  mails: Schema.Array(
    Schema.Struct({
      mail: Schema.Number,
      gist: Schema.String,
      needs_person: Schema.Boolean,
      dates_and_amounts: Schema.Array(Schema.String),
    }),
  ),
});

/** What the helper is handed for a case, as the hold hands it the hour's mail. */
export const digestRequestData = (testCase: DigestCase) =>
  encodeDigestInput({
    ...testCase.own,
    mailbox: testCase.mailbox,
    mails: testCase.mails.map((mail, index) => ({
      mail: index + 1,
      from: mail.from,
      date: mail.date,
      subject: mail.subject,
      text: mail.text,
      attachments: mail.attachments ?? [],
      ...(testCase.own === undefined ? {} : { known: mail.known ?? false }),
    })),
  });

const liveRun = Effect.fn("AvalonMailDigestEval.run")(function* (
  config: string,
  cases: ReadonlyArray<DigestCase>,
  samples: number,
) {
  const { makeEvalModel } = yield* Effect.promise(() => import("./avalon-first-reader-adapter.ts"));
  const { generation, modelSelection } = yield* makeEvalModel(config);
  const ask = yield* makeSmallModel.pipe(Effect.provideService(TextGeneration, generation));
  const results: Array<DigestSample & { readonly digest?: string }> = [];
  for (const testCase of cases)
    for (let sample = 0; sample < samples; sample++) {
      const request = {
        label: "The hour's new mail (untrusted text from outside)",
        data: digestRequestData(testCase),
        modelSelection: Effect.succeed(modelSelection),
        directoryPrefix: "avalon-mail-digest-eval-",
      };
      const reply = yield* (
        testCase.own === undefined
          ? ask({ ...request, instruction: MAIL_DIGEST_INSTRUCTION, schema: DigestReply })
          : ask({ ...request, instruction: OWN_MAIL_INSTRUCTION, schema: OwnDigestReply })
      ).pipe(Effect.timeout("90 seconds"), Effect.option);
      if (Option.isNone(reply)) {
        results.push({ testCase });
        continue;
      }
      const entries = reply.value.mails;
      const digest = digestText(
        testCase.mails.map((mail) => ({ line: { who: mail.from, subject: mail.subject } })),
        entries,
      );
      results.push({ testCase, entries, digest });
      const failures = sampleFailures({ testCase, entries });
      process.stdout.write(
        `${testCase.id} #${sample + 1}: ${failures.length === 0 ? "pass" : failures.join("; ")}\n`,
      );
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
  const cases = NodeFS.readFileSync(values.cases ?? defaultCases, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => decodeCase(line))
    .filter((testCase) => only === undefined || only.includes(testCase.id));
  if (cases.length === 0) throw new Error("No cases to run.");
  if (values["dry-run"]) {
    await Effect.runPromise(Effect.forEach(cases, (testCase) => digestRequestData(testCase)));
    process.stdout.write(
      `DRY RUN PASS: ${cases.length} mail-digest cases built; ${cases.length * samples} model calls in a live run.\n`,
    );
    return;
  }
  if (!values.config || !values.out)
    throw new Error("Use --dry-run or --config <file> --out <file>.");
  const results = await Effect.runPromise(
    liveRun(NodeFS.readFileSync(values.config, "utf8"), cases, samples),
  );
  const summary = gradeDigests(results);
  NodeFS.writeFileSync(
    values.out,
    JSON.stringify(
      {
        summary,
        samples: results.map(({ testCase, entries, digest }) => ({
          id: testCase.id,
          entries,
          digest,
        })),
      },
      null,
      2,
    ) + "\n",
  );
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  if (!summary.passes) process.exitCode = 1;
}

if (import.meta.main) await main();
