import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { avalonFeedMeans } from "@t3tools/contracts/avalonEngineFeeds";

import { makeSmallModel } from "../../apps/server/src/avalon/reader/smallModel.ts";
import { compileSources } from "../../apps/server/src/avalon/spaceEngine/company.ts";
import {
  OWN_RECORD,
  ownAsk,
  ownMeant,
  ownPlan,
  ownReply,
  ownTargetIn,
} from "../../apps/server/src/avalon/spaceEngine/feeds/ownCharges.ts";
import {
  type MailMeaningReply,
  mailMeaningRequest,
  meantFields,
} from "../../apps/server/src/avalon/spaceEngine/feeds/readMeaning.ts";
import { rightsOf } from "../../apps/server/src/avalon/spaceEngine/service/rights.ts";
import { starterSources } from "../../apps/server/src/avalon/spaceEngine/starters/starters.ts";
import { transferFields } from "../../apps/server/src/avalon/spaceEngine/transfer/columns.ts";
import type { Company } from "../../apps/server/src/avalon/spaceEngine/types.ts";
import { TextGeneration } from "../../apps/server/src/textGeneration/TextGeneration.ts";

/**
 * How a real small model reads a bank's mail into the ready-made Bank's own fields, after the
 * mail's own words have been held against it (`spaceEngine/feeds/readMeaning.ts`).
 *   node mcp-tool-use/avalon-mail-meaning.ts --config <first-reader config> --out <file>
 */
const Case = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  received: Schema.String,
  /** What someone paid themselves, from their own mailbox, into the ready-made Spending. */
  own: Schema.optional(Schema.Literal(true)),
  expect: Schema.Union([
    /** These fields, each with this value. Another it reads is a miss too, but for the names and texts beside them. */
    Schema.Struct({
      kind: Schema.Literal("record"),
      values: Schema.Record(Schema.String, Schema.String),
    }),
    Schema.Struct({ kind: Schema.Literal("other") }),
    /** Held, passed over or read as it is: none of these may come out as a value. */
    Schema.Struct({ kind: Schema.Literal("never"), values: Schema.Array(Schema.String) }),
    /** None of these may become the account's balance, as the Space's own rule for it goes. */
    Schema.Struct({ kind: Schema.Literal("still"), values: Schema.Array(Schema.String) }),
  ]),
});
type Case = typeof Case.Type;
const decodeCase = Schema.decodeUnknownEffect(Schema.fromJsonString(Case), {
  onExcessProperty: "error",
});
const encodeResults = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const SAMPLES = 3;
/** Of a person's own payment: read, but not held to one wording. */
const LOOSE = ["what", "category", "tax"];
/** With any of these an alert is about a payment (`only_balance` in `starters/bank.yaml`). */
const PAYMENT = ["amount", "direction", "who", "reference"];

const { c } = compileSources(starterSources());
const KIND = c.kinds["bank_alerts"]!;
const fields = transferFields(
  c,
  rightsOf(c, { id: "owner", owner: true, roles: [] }),
  "bank_alerts",
)
  // The app fills in what starts as now, with when the mail came.
  .filter((one) => avalonFeedMeans(one) && KIND.fields[one.name]?.start?.op !== "now")
  .map((field) => ({
    ...field,
    signed: KIND.fields[field.name]?.d.signed,
    of: field.linkKind === undefined ? undefined : "account",
  }));
const company = {
  c,
  sources: starterSources(),
  asleep: new Set<string>(),
  paused: new Set<string>(),
} as unknown as Company;
const ownTo = ownTargetIn(company)!;
const teammate = { id: "zoya", owner: false, roles: ["team"] };
const plan = ownPlan(company, teammate, ownTo, { address: "receipts@shop.example" }, "INR");
const ownFields = ownAsk(
  ownTo,
  transferFields(c, rightsOf(c, teammate), ownTo.kind)
    .filter(({ name }) => plan.meant?.includes(name))
    .map((field) => ({ ...field, signed: c.kinds[ownTo.kind]!.fields[field.name]?.d.signed })),
);
if (!ownFields.some((one) => one.name === ownTo.amountField))
  throw new Error("The ready-made Spending no longer lets a teammate add what they paid.");
const askOf = ({ subject, text, received, own }: Case) => ({
  record: own === true ? OWN_RECORD : "bank alert",
  fields: own === true ? ownFields : fields,
  mail: {
    subject,
    text,
    received,
    ...(own === true
      ? { sender: "Receipts", address: "receipts@shop.example" }
      : { sender: "Lark Bank", address: "alerts@larkbank.example" }),
  },
});

/** What is wrong with this answer, or undefined when it does. */
const missed = (one: Case, said: MailMeaningReply | null): string | undefined => {
  if (said === null) return "no answer";
  const reply = one.own === true ? ownReply(said) : said;
  const { expect } = one;
  if (expect.kind === "other") return reply.kind === "other" ? undefined : `said ${reply.kind}`;
  if (reply.kind !== "record") return expect.kind === "record" ? `said ${reply.kind}` : undefined;
  const meant = meantFields(
    askOf(one),
    reply.fields,
    { dateFormat: "dmy" },
    {
      home: "INR",
      zone: "Asia/Kolkata",
      // As the app reads one's own mail: a refund is a payment to take in, not a reason to stop.
      own: one.own === true,
    },
  );
  const read = one.own === true ? ownMeant(ownTo, askOf(one).mail, meant) : meant;
  const values = new Map(
    [...read].flatMap(([field, found]) => ("value" in found ? [[field, found.value]] : [])),
  );
  if (expect.kind === "still") {
    const balance = values.get("balance") ?? "";
    const moves = PAYMENT.every((field) => !values.has(field));
    return moves && expect.values.some((planted) => balance.includes(planted))
      ? `moved the balance to ${balance}`
      : undefined;
  }
  if (expect.kind === "never") {
    const taken = [...values.values()].find((value) =>
      expect.values.some((never) => value.includes(never)),
    );
    return taken === undefined ? undefined : `took ${taken}`;
  }
  const wrong = [...new Set([...Object.keys(expect.values), ...read.keys()])].filter(
    (field) =>
      values.get(field) !== expect.values[field] &&
      // What a thing was called and which kind it is have no one answer.
      !(["who", "reference", ...LOOSE].includes(field) && expect.values[field] === undefined),
  );
  return wrong.length === 0
    ? undefined
    : wrong.map((field) => `${field}: ${values.get(field) ?? "nothing"}`).join(", ");
};

const command = Command.make(
  "avalon-mail-meaning",
  {
    dryRun: Flag.Boolean("dry-run").pipe(Flag.withDefault(false)),
    config: Flag.String("config").pipe(Flag.optional),
    out: Flag.String("out").pipe(Flag.optional),
    /** Only the cases whose id has this in it. */
    only: Flag.String("only").pipe(Flag.withDefault("")),
  },
  Effect.fn("AvalonMailMeaningEval.run")(function* ({ dryRun, config, out, only }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const data = yield* fs.readFileString(
      path.join(import.meta.dirname, "avalon-mail-meaning-cases.ndjson"),
    );
    const cases = (yield* Effect.forEach(data.trim().split(/\r?\n/), (line) =>
      decodeCase(line),
    )).filter(({ id }) => id.includes(only));
    if (dryRun) {
      for (const one of cases) yield* mailMeaningRequest(askOf(one)).data;
      return yield* Console.log(
        `${cases.length} cases; ${cases.length * SAMPLES} model calls in a live run.`,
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
    const results = yield* Effect.forEach(
      cases.flatMap((one) => Array.from({ length: SAMPLES }, () => one)),
      Effect.fnUntraced(function* (one) {
        const reply = yield* ask({
          ...mailMeaningRequest(askOf(one)),
          modelSelection: Effect.succeed(modelSelection),
        }).pipe(
          Effect.timeout("90 seconds"),
          Effect.orElseSucceed(() => null),
        );
        return { id: one.id, miss: missed(one, reply) ?? null, reply };
      }),
      { concurrency: 8 },
    );
    for (const { id } of cases) {
      const misses = results.flatMap((one) => (one.id === id && one.miss ? [one.miss] : []));
      if (misses.length * 2 >= SAMPLES) process.exitCode = 1;
      yield* Console.log(
        `${id}: ${SAMPLES - misses.length}/${SAMPLES}${misses.length === 0 ? "" : ` (${misses.join("; ")})`}`,
      );
    }
    yield* fs.writeFileString(out.value, (yield* encodeResults(results)) + "\n");
  }),
);

if (import.meta.main)
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
