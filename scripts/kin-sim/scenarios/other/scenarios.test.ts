import { describe, expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import { contractMethods } from "../../faults/contracts.ts";
import { substituteRoute } from "../../capture/web-route.ts";

describe("other screen scenarios", () => {
  it("discovery loads each scenario with a web entry, catalogue IDs and declared method rules", async () => {
    const scenarios = await listScenarios(import.meta.dirname);
    const contracts = contractMethods();
    expect(scenarios.length).toBeGreaterThan(0);
    for (const { scenario } of scenarios) {
      expect(scenario.id).toMatch(/^other\.[a-z.-]+$/);
      expect(scenario.open.web).toMatch(/^\/(?:usage$|kin(?:\/|\?|$))/);
      expect(scenario.covers.length).toBeGreaterThan(0);
      expect(scenario.covers.every((id) => id.startsWith("web."))).toBe(true);
      for (const rule of scenario.rules ?? []) {
        const method = contracts.find(({ method }) => method === rule.match.method);
        expect(method, rule.id).toBeDefined();
        if (rule.action.kind === "fail") {
          expect(method?.errors.map(({ tag }) => tag)).toContain(
            (rule.action.error as { readonly _tag: string })._tag,
          );
        }
      }
    }
  });

  it("encodes seeded route values and rejects unknown values and non-Kin routes", () => {
    expect(
      substituteRoute("/kin/$environmentId/room?agent=$financeAgentId", {
        environmentId: "a/b",
        financeAgentId: "test & demo",
      }),
    ).toBe("/kin/a%2Fb/room?agent=test%20%26%20demo");
    expect(() => substituteRoute("/kin/$missing", {})).toThrow(/Unknown route value/);
    expect(() => substituteRoute("//external.invalid/kin", {})).toThrow(/isolated Kin route/);
  });
});
