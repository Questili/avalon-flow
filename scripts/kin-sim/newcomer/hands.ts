#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { sessionPaths } from "./journal.ts";
import { notes, roles, themes, validate, type Args, type Input } from "./protocol.ts";
import { resolveTemperament, temperaments } from "./temperament.ts";
import { workerShell } from "./shell.ts";
import { ask, start, stop } from "./session.ts";

const session = Flag.String("session");
const expect = Flag.String("expect").pipe(
  Flag.withDescription("What I think will happen before I act."),
);
const coordinate = (name: string) =>
  Argument.String(name).pipe(Argument.withSchema(Schema.FiniteFromString));
const dimension = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(200),
  Schema.isLessThanOrEqualTo(2560),
);

class HandsError extends Schema.TaggedError<HandsError, { readonly brand: unique symbol }>()(
  "HandsError",
  { message: Schema.String },
) {}
const attempt = <A>(try_: () => Promise<A>) =>
  Effect.tryPromise({
    try: try_,
    catch: (error) =>
      new HandsError({
        message: error instanceof Error ? error.message : "First-time worker failed",
      }),
  });

const encodeLook = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      picture: Schema.String,
      width: Schema.Number,
      height: Schema.Number,
      address: Schema.String,
      title: Schema.String,
      imageWidth: Schema.optionalKey(Schema.Number),
      imageHeight: Schema.optionalKey(Schema.Number),
      origin: Schema.optionalKey(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
    }),
  ),
);

const send = Effect.fn("hands.send")(function* (dir: string, input: Input) {
  const reply = yield* attempt(async () => {
    validate(input);
    return ask(await sessionPaths(dir), input);
  });
  for (const message of reply.messages ?? []) yield* Console.log(message);
  if (reply.look) yield* encodeLook(reply.look).pipe(Effect.flatMap(Console.log));
  if (!reply.ok) return yield* new HandsError({ message: reply.message });
});

const optionalNumber = (name: string, max: number) =>
  Flag.String(name).pipe(
    Flag.withSchema(
      Schema.FiniteFromString.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(max),
      ),
    ),
    Flag.optional,
  );

const startCli = Command.make(
  "start",
  {
    session,
    temperament: Flag.Literals("temperament", temperaments).pipe(Flag.withDefault("calm" as const)),
    glance: Flag.Boolean("glance").pipe(Flag.withDefault(false)),
    noGlance: Flag.Boolean("no-glance").pipe(Flag.withDefault(false)),
    announceWaits: optionalNumber("announce-waits", 30_000),
    jobClock: optionalNumber("job-clock", 86_400),
    jobActions: optionalNumber("job-actions", 100_000),
    recentScreens: optionalNumber("recent-screens", 10_000),
    instance: Flag.String("instance"),
    hidePath: Flag.Boolean("hide-path").pipe(Flag.withDefault(false)),
    showPath: Flag.Boolean("show-path").pipe(Flag.withDefault(false)),
    surface: Flag.Literals("surface", ["web"]).pipe(Flag.withDefault("web" as const)),
    as: Flag.Literals("as", roles),
    width: Flag.String("width").pipe(Flag.withSchema(dimension), Flag.withDefault(1440)),
    height: Flag.String("height").pipe(Flag.withSchema(dimension), Flag.withDefault(900)),
    theme: Flag.Literals("theme", themes).pipe(Flag.withDefault("light" as const)),
  },
  ({
    temperament,
    glance,
    noGlance,
    announceWaits,
    jobClock,
    jobActions,
    recentScreens,
    showPath,
    hidePath,
    ...config
  }) =>
    attempt(() => {
      if (glance && noGlance) throw new Error("Choose either --glance or --no-glance");
      if (hidePath && showPath) throw new Error("Choose either --hide-path or --show-path");
      return start({
        ...config,
        hidePath: !showPath,
        temperament: resolveTemperament({
          temperament,
          ...(glance || noGlance ? { glance } : {}),
          ...(Option.isSome(announceWaits) ? { announceWaits: announceWaits.value } : {}),
          ...(Option.isSome(jobClock) ? { jobClock: jobClock.value } : {}),
          ...(Option.isSome(jobActions) ? { jobActions: jobActions.value } : {}),
          ...(Option.isSome(recentScreens) ? { recentScreens: recentScreens.value } : {}),
        }),
      });
    }),
);
const stopCli = Command.make("stop", { session }, ({ session }) =>
  attempt(async () => stop(await sessionPaths(session))),
);
const look = Command.make("look", { session }, ({ session }) =>
  send(session, { command: "look", args: [] }),
);
const closer = Command.make(
  "look-closer",
  { session, x: coordinate("x"), y: coordinate("y") },
  ({ session, x, y }) => send(session, { command: "look-closer", args: [x, y] }),
);
const resumed = Command.make("resumed", { session }, ({ session }) =>
  send(session, { command: "resumed", args: [] }),
);

const pointers = (["click", "double-click", "right-click", "hover"] as const).map((command) =>
  Command.make(
    command,
    { session, expect, x: coordinate("x"), y: coordinate("y") },
    ({ session, expect, x, y }) => send(session, { command, expect, args: [x, y] }),
  ),
);
const scroll = Command.make(
  "scroll",
  {
    session,
    expect,
    x: coordinate("x"),
    y: coordinate("y"),
    deltaY: coordinate("deltaY"),
  },
  ({ session, expect, x, y, deltaY }) =>
    send(session, { command: "scroll", expect, args: [x, y, deltaY] }),
);
const textAction = (["type", "key", "wait"] as const).map((command) =>
  Command.make(
    command,
    {
      session,
      expect,
      value: Argument.String(command === "wait" ? "ms" : command === "key" ? "combo" : "text"),
    },
    ({ session, expect, value }) => {
      const args: Args = [command === "wait" ? Number(value) : value];
      return send(session, { command, expect, args });
    },
  ),
);
const history = (["back", "forward", "reload", "open-app"] as const).map((command) =>
  Command.make(command, { session, expect }, ({ session, expect }) =>
    send(session, { command, expect, args: [] }),
  ),
);
const notebook = notes.map((command) =>
  Command.make(
    command,
    { session, text: Argument.String(command === "say" ? "text" : "why") },
    ({ session, text }) => send(session, { command, args: [text] }),
  ),
);

const note = Command.make("note").pipe(
  Command.withSubcommands([
    Command.make("add", { session, line: Argument.String("line") }, ({ session, line }) =>
      send(session, { command: "note", args: ["add", line] }),
    ),
    Command.make("drop", { session, n: coordinate("n") }, ({ session, n }) =>
      send(session, { command: "note", args: ["drop", n] }),
    ),
    Command.make("list", { session }, ({ session }) =>
      send(session, { command: "note", args: ["list"] }),
    ),
  ]),
);
const shell = Command.make("shell", { session }, ({ session }) =>
  attempt(async () => workerShell(await sessionPaths(session))),
);

export const hands = Command.make("hands").pipe(
  Command.withDescription(
    "Use a picture, pointer and keyboard on one isolated Avalon Flow web session.",
  ),
  Command.withSubcommands([
    startCli,
    stopCli,
    shell,
    note,
    look,
    closer,
    resumed,
    ...pointers,
    scroll,
    ...textAction,
    ...history,
    ...notebook,
  ]),
);

if (import.meta.main)
  Command.run(hands, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
