import { expect, it } from "vite-plus/test";
import { assertWireRule } from "../../../core/rules.ts";
import { collectionRecipes } from "./collections.ts";
import { nativeChatLink } from "./recipe.ts";

it("opens a seeded chat on the registered native route, including its message anchor", () => {
  expect(nativeChatLink("test-dev://kin/placeholder", "/kin/env/team/print?message=proof")).toBe(
    "test-dev://kin/env/team/chats/print?message=proof",
  );
  expect(() =>
    nativeChatLink("test-dev://kin/placeholder", "https://example.invalid/kin/env/team/print"),
  ).toThrow("Expected a seeded web chat path");
});

it("keeps the attention fixtures in the encoded RPC shape", () => {
  for (const [id, plan] of Object.entries(collectionRecipes)) {
    if (!id.startsWith("attention.") || !("route" in plan)) continue;
    expect(plan.rules?.some((rule) => rule.match.method === "kin.pulse.subscribe")).toBe(true);
    for (const rule of plan.rules ?? []) assertWireRule(rule);
  }
});
