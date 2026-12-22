import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

import { agentWorkLimits } from "./agentWorkLimits.ts";

it.effect.each([
  { settings: {}, expected: false },
  { settings: { AVALON_AGENT_WORK_LIMITS: "false" }, expected: false },
  { settings: { AVALON_AGENT_WORK_LIMITS: "true" }, expected: true },
])("reads the host switch: $settings", ({ settings, expected }) =>
  Effect.gen(function* () {
    assert.strictEqual(yield* agentWorkLimits, expected);
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings)))),
);
