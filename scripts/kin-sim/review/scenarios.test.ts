import { expect, it } from "vite-plus/test";
import { listScenarios } from "../core/scenarios.ts";
import { planPhone } from "../phone/plan.ts";
import { planMotion, webMarks } from "./web-plan.ts";
import { adoptedMotion, reviewScenarios } from "./scenarios.ts";

it("loads exactly forty priority interactions without manufacturing catalogue coverage", async () => {
  const modules = await listScenarios();
  const ids = new Set([...adoptedMotion, ...reviewScenarios.map(({ id }) => id)]);
  const marked = modules.filter(({ scenario }) => ids.has(scenario.id));
  expect(ids.size).toBe(40);
  expect(marked).toHaveLength(40);
  expect(webMarks.size).toBe(38);
  for (const { scenario } of marked) {
    expect(scenario.motion, scenario.id).toBe(true);
    if (scenario.open.web) {
      for (const width of [390, 1440]) {
        const plan = planMotion(scenario, width);
        expect(plan.main.as, scenario.id).toBe("owner");
        expect(plan.action.target, scenario.id).not.toBe("");
      }
      const proof = scenario.webProof;
      const actions = [
        ...(proof?.before ?? []),
        ...(proof?.steps ?? scenario.steps ?? []),
        ...(proof?.after ?? []),
      ];
      expect(
        actions.some(({ do: action }) => ["tap", "type", "scroll"].includes(action)),
        scenario.id,
      ).toBe(true);
    } else {
      expect(scenario.open.phone, scenario.id).toBeTruthy();
      if (scenario.open.phone?.startsWith("kin")) {
        const phone = planPhone(scenario, "kin");
        expect(phone.steps.length, scenario.id).toBeGreaterThan(0);
      }
    }
  }
});
