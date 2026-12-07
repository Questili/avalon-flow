import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig } from "../../config.ts";
import { makeFakeTools } from "./FakeTools.ts";
import * as Marking from "./marking.ts";

/**
 * `kin-verify` with `KIN_DEV_FAKE_TOOLS=1`: a vendor's tool server and the decision model that
 * judges its tools both answer from `kin-fake-tools.json` in the state folder. Only with a dev
 * server (`devUrl`), so an installed host never offers it; and even there it answers only its own
 * invented host, so the egress guard refuses everything it refused before.
 */
export const devFakeTools = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const raw = yield* Config.String("KIN_DEV_FAKE_TOOLS").pipe(Config.withDefault(""));
  if (config.devUrl === undefined || raw.trim() === "" || raw.trim() === "0") return undefined;
  const path = (yield* Path.Path).join(config.stateDir, "kin-fake-tools.json");
  return { path, fake: makeFakeTools(path) };
});

/** The host's small model, or with the fake tools on, the fake that judges them from the file. */
export const decisionModel = Layer.unwrap(
  Effect.gen(function* () {
    const dev = yield* devFakeTools;
    if (dev === undefined) return Marking.smallModelLayer;
    yield* Effect.logWarning(`Kin judges connected tools from the fake at ${dev.path}`);
    return Layer.succeed(Marking.KinDecisionModel, dev.fake.decisionModel);
  }),
);
