import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  KIN_PROVIDER_FACTS,
  kinAgentDriverAllowed,
  kinAgentProvidersSummary,
  type KinProviderFacts,
} from "./kinProviders.ts";

it.effect.each([
  ["antigravity", true, true, true],
  ["antigravity", false, true, false],
  ["antigravity", true, false, false],
  ["antigravity", false, false, false],
  ["acpRegistry", false, true, true],
  ["acpRegistry", true, false, false],
  ["codex", true, false, true],
  ["codex", false, true, false],
] as const)("admission for %s (switch %s, dev %s)", ([driver, enabled, devServer, allowed]) =>
  Effect.sync(() => assert.strictEqual(kinAgentDriverAllowed(driver, enabled, devServer), allowed)),
);

it.effect("summarizes default, switch-gated, and dev-only providers from KIN_PROVIDER_FACTS", () =>
  Effect.sync(() => {
    const summary = kinAgentProvidersSummary();
    assert.strictEqual(
      summary,
      "Claude by default; OpenAI with Agents on other providers enabled in Settings; ACP agent (dev) and Gemini on a dev server",
    );
    for (const facts of KIN_PROVIDER_FACTS) {
      assert.isTrue(summary.includes(facts.label));
    }
  }),
);

it.effect("formats custom provider lists across default, switch-gated, and dev-only buckets", () =>
  Effect.sync(() => {
    const sample = (
      overrides: Pick<KinProviderFacts, "driver" | "label" | "behindSwitch" | "devOnly">,
    ): KinProviderFacts => ({
      effortOption: "effort",
      lacks: [],
      limits: [],
      ...overrides,
    });

    assert.strictEqual(kinAgentProvidersSummary([]), "");
    assert.strictEqual(
      kinAgentProvidersSummary([
        sample({ driver: "a", label: "Alpha", behindSwitch: false, devOnly: false }),
        sample({ driver: "b", label: "Beta", behindSwitch: false, devOnly: false }),
        sample({ driver: "c", label: "Gamma", behindSwitch: true, devOnly: false }),
        sample({ driver: "d", label: "Delta", behindSwitch: true, devOnly: false }),
        sample({ driver: "e", label: "Epsilon", behindSwitch: true, devOnly: false }),
        sample({ driver: "f", label: "Zeta", behindSwitch: false, devOnly: true }),
      ]),
      "Alpha and Beta by default; Gamma, Delta and Epsilon with Agents on other providers enabled in Settings; Zeta on a dev server",
    );
  }),
);
