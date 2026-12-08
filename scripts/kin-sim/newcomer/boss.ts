#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { auditWorker } from "./audit.ts";
import { sessionPaths } from "./journal.ts";
import { notify } from "./session.ts";
import { writeSheet } from "./sheet.ts";
import { markStart, markTask, results, writeSummary, type Level } from "./tasks.ts";

const session = Flag.String("session");
const id = Flag.String("id");
class BossError extends Schema.TaggedError<BossError, { readonly brand: unique symbol }>()(
  "BossError",
  { message: Schema.String },
) {}
const attempt = <A>(try_: () => Promise<A>) =>
  Effect.tryPromise({
    try: try_,
    catch: (error) =>
      new BossError({ message: error instanceof Error ? error.message : "Boss command failed" }),
  });

const positiveInt = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));

const begin = Command.make(
  "task-begin",
  {
    session,
    id,
    goal: Flag.String("goal"),
    attempt: Flag.String("attempt").pipe(Flag.withSchema(positiveInt), Flag.withDefault(1)),
    best: Flag.String("best").pipe(
      Flag.withSchema(
        Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
      ),
      Flag.optional,
    ),
  },
  ({ session, id, goal, best, attempt: n }) =>
    attempt(async () =>
      markTask(await sessionPaths(session), {
        kind: "begin",
        id,
        goal,
        attempt: n,
        ...(Option.isSome(best) ? { best: best.value } : {}),
      }),
    ).pipe(Effect.flatMap((warning) => (warning ? Console.warn(warning) : Effect.void))),
);

const end = Command.make(
  "task-end",
  { session, id, result: Flag.Literals("result", results) },
  ({ session, id, result }) =>
    attempt(async () => markTask(await sessionPaths(session), { kind: "end", id, result })),
);
const hint = Command.make(
  "hint",
  {
    session,
    level: Flag.Literals("level", ["1", "2", "3"]),
    text: Flag.String("text"),
  },
  ({ session, level, text }) =>
    attempt(async () =>
      markTask(await sessionPaths(session), { kind: "hint", level: Number(level) as Level, text }),
    ),
);
const summary = Command.make("summary", { session }, ({ session }) =>
  attempt(async () => writeSummary(await sessionPaths(session))),
);
const sheet = Command.make("sheet", { session, task: Flag.String("task") }, ({ session, task }) =>
  attempt(async () => writeSheet(await sessionPaths(session), task)).pipe(
    Effect.flatMap((files) => Console.log(files.join("\n"))),
  ),
);

const premise = Command.make(
  "premise",
  {
    session,
    id,
    check: Flag.String("check"),
    ok: Flag.Boolean("ok").pipe(Flag.withDefault(false)),
    bad: Flag.Boolean("bad").pipe(Flag.withDefault(false)),
  },
  ({ session, id, check, ok, bad }) =>
    attempt(async () => {
      if (ok === bad) throw new Error("Choose exactly one of --ok and --bad");
      await markTask(await sessionPaths(session), { kind: "premise", id, check, ok });
    }),
);

const audit = Command.make(
  "audit-worker",
  { session, transcript: Flag.String("transcript") },
  ({ session, transcript }) =>
    attempt(async () => auditWorker(await sessionPaths(session), transcript)).pipe(
      Effect.flatMap((report) => Console.log(JSON.stringify(report, null, 2))),
    ),
);

const interrupt = Command.make(
  "interrupt",
  { session, text: Flag.String("text") },
  ({ session, text }) =>
    attempt(async () => {
      await markTask(await sessionPaths(session), { kind: "interrupt", text });
    }),
);

const openNotification = Command.make(
  "open-notification",
  { session, link: Argument.String("deep-link") },
  ({ session, link }) => attempt(async () => notify(await sessionPaths(session), link)),
);

const relevant = Command.make(
  "mark-start",
  { session, seq: Flag.String("seq").pipe(Flag.withSchema(positiveInt)) },
  ({ session, seq }) => attempt(async () => markStart(await sessionPaths(session), seq)),
);

export const boss = Command.make("boss").pipe(
  Command.withDescription("Mark tasks and read private first-time worker evidence."),
  Command.withSubcommands([
    begin,
    end,
    hint,
    premise,
    interrupt,
    openNotification,
    audit,
    relevant,
    summary,
    sheet,
  ]),
);

if (import.meta.main)
  Command.run(boss, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
