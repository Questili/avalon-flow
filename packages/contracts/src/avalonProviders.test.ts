import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { avalonAgentDriverAllowed } from "./avalonProviders.ts";

it.effect.each([
  ["antigravity", true, true, true],
  ["antigravity", false, true, true],
  ["antigravity", true, false, true],
  ["antigravity", false, false, true],
  ["acpRegistry", false, true, true],
  ["acpRegistry", true, false, false],
  ["codex", true, false, true],
  ["codex", false, false, true],
  ["claudeAgent", false, false, true],
  ["opencode", false, false, true],
  ["unknown", true, true, false],
] as const)("admission for %s (switch %s, dev %s)", ([driver, enabled, devServer, allowed]) =>
  Effect.sync(() =>
    assert.strictEqual(avalonAgentDriverAllowed(driver, enabled, devServer), allowed),
  ),
);
