import { expect, it } from "vitest";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const candidates = import.meta.glob<{ readonly default?: SimScenario }>(
  ["./*.ts", "!./*.test.ts"],
  {
    eager: true,
  },
);

it("discovers each chat fixture once and assigns each catalogue entry to one scenario", async () => {
  const loaded = await listScenarios(import.meta.dirname);
  const expected = Object.values(candidates).flatMap((one) =>
    one.default === undefined ? [] : [one.default.id],
  );
  expect(expected.length).toBeGreaterThan(0);
  expect(loaded.map(({ scenario }) => scenario.id)).toEqual(expected.toSorted());
  const claims = loaded.flatMap(({ scenario }) => scenario.covers);
  expect(new Set(claims).size).toBe(claims.length);
  for (const { scenario } of loaded) {
    expect(scenario.id).toMatch(/^chat-messages\.[a-z0-9-]+$/);
    expect(scenario.covers.length).toBeGreaterThan(0);
    expect(scenario.open.web).toMatch(/^chat:|^\/kin/);
    if (scenario.covers.some((id) => id.startsWith("phone."))) {
      expect(scenario.open.phone).toContain("Chats");
    }
  }
});
