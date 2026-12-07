#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { sessionPaths } from "./journal.ts";
import { notes, roles, surfaces, themes, validate, type Args, type Input } from "./protocol.ts";
import { resolveTemperament, temperaments } from "./temperament.ts";
import { runSandboxedHandsShell } from "./sandbox.ts";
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
      unit: Schema.optionalKey(Schema.Literals(["pt", "dp"])),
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
    surface: Flag.Literals("surface", surfaces).pipe(Flag.withDefault("web" as const)),
    platform: Flag.Literals("platform", ["ios", "android"]).pipe(Flag.optional),
    device: Flag.String("device").pipe(Flag.optional),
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
    surface,
    platform,
    device,
    ...config
  }) =>
    attempt(() => {
      if (glance && noGlance) throw new Error("Choose either --glance or --no-glance");
      if (hidePath && showPath) throw new Error("Choose either --hide-path or --show-path");
      const target =
        surface === "phone"
          ? (() => {
              if (Option.isNone(device) || !device.value.trim() || Option.isNone(platform))
                throw new Error("Phone requires --device <name> and --platform ios|android");
              return { surface, platform: platform.value, device: device.value };
            })()
          : { surface };
      if (surface === "web" && (Option.isSome(device) || Option.isSome(platform)))
        throw new Error("--device and --platform are for the phone surface");
      return start({
        ...target,
        ...config,
        hidePath: !showPath,
        temperament: resolveTemperament(
          {
            temperament,
            ...(glance || noGlance ? { glance } : {}),
            ...(Option.isSome(announceWaits) ? { announceWaits: announceWaits.value } : {}),
            ...(Option.isSome(jobClock) ? { jobClock: jobClock.value } : {}),
            ...(Option.isSome(jobActions) ? { jobActions: jobActions.value } : {}),
            ...(Option.isSome(recentScreens) ? { recentScreens: recentScreens.value } : {}),
          },
          surface,
        ),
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
  {
    session,
    x: coordinate("x"),
    y: coordinate("y"),
    width: Argument.optional(coordinate("width")),
    height: Argument.optional(coordinate("height")),
  },
  ({ session, x, y, width, height }) =>
    send(session, {
      command: "look-closer",
      args:
        Option.isSome(width) && Option.isSome(height)
          ? [x, y, width.value, height.value]
          : Option.isNone(width) && Option.isNone(height)
            ? [x, y]
            : [x, y, Number.NaN],
    }),
);
const resumed = Command.make("resumed", { session }, ({ session }) =>
  send(session, { command: "resumed", args: [] }),
);

const pointers = (
  ["click", "double-click", "right-click", "hover", "tap", "long-press"] as const
).map((command) =>
  Command.make(
    command,
    { session, expect, x: coordinate("x"), y: coordinate("y") },
    ({ session, expect, x, y }) => send(session, { command, expect, args: [x, y] }),
  ),
);
const swipe = Command.make(
  "swipe",
  {
    session,
    expect,
    x1: coordinate("x1"),
    y1: coordinate("y1"),
    x2: coordinate("x2"),
    y2: coordinate("y2"),
  },
  ({ session, expect, x1, y1, x2, y2 }) =>
    send(session, { command: "swipe", expect, args: [x1, y1, x2, y2] }),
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
const history = (["back", "forward", "reload", "open-app", "home-and-return"] as const).map(
  (command) =>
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
const box = Command.make("box", { session }, ({ session }) =>
  attempt(async () => {
    const result = await runSandboxedHandsShell(await sessionPaths(session));
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.code !== 0) throw new Error(`Sandboxed worker exited with code ${result.code}`);
  }),
);

export const hands = Command.make("hands").pipe(
  Command.withDescription(
    "Use a picture, pointer and keyboard on one isolated Avalon Flow session.",
  ),
  Command.withSubcommands([
    startCli,
    stopCli,
    shell,
    box,
    note,
    look,
    closer,
    resumed,
    ...pointers,
    scroll,
    swipe,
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
