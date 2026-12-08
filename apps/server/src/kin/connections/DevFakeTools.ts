import type { ReleaseChannel } from "@t3tools/shared/releaseResource";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig, telemetryChannel } from "../../config.ts";
import { makeFakeTools } from "./FakeTools.ts";
import * as Marking from "./marking.ts";

/**
 * Whether a dev fake may answer at all: a dev server (`devUrl`) in a build no release workflow
 * made. The channel is baked in when a release is built, so no flag or variable turns a release
 * binary's fakes on.
 */
export const devFakesAllowed = (devUrl: URL | undefined, channel: ReleaseChannel) =>
  channel === "dev" && devUrl !== undefined;

/**
 * `kin-verify` with `KIN_DEV_FAKE_TOOLS=1`: a vendor's tool server and the decision model that
 * judges its tools both answer from `kin-fake-tools.json` in the state folder. The fake answers
 * only its own invented host, beneath the egress guard (`DevFakeMail.egress`).
 */
export const devFakeToolsIn = Effect.fn("KinDevFakeTools.in")(function* (channel: ReleaseChannel) {
  const config = yield* ServerConfig;
  const raw = yield* Config.String("KIN_DEV_FAKE_TOOLS").pipe(Config.withDefault(""));
  if (!devFakesAllowed(config.devUrl, channel) || raw.trim() === "" || raw.trim() === "0")
    return undefined;
  const path = (yield* Path.Path).join(config.stateDir, "kin-fake-tools.json");
  return { path, fake: makeFakeTools(path) };
});

export const devFakeTools = devFakeToolsIn(telemetryChannel);

/** The host's small model, or with the fake tools on, the fake that judges them from the file. */
export const decisionModel = Layer.unwrap(
  Effect.gen(function* () {
    const dev = yield* devFakeTools;
    if (dev === undefined) return Marking.smallModelLayer;
    yield* Effect.logWarning(`Kin judges connected tools from the fake at ${dev.path}`);
    return Layer.succeed(Marking.KinDecisionModel, dev.fake.decisionModel);
  }),
);
