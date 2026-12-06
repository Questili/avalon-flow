import { expect, it } from "vite-plus/test";
import { decodeRules } from "../../../core/rules.ts";
import { phoneCase } from "../../../scenarios/chat-shell/phone.ts";
import { planPhone } from "../../plan.ts";
import { shellCOverrides } from "../shell-c.ts";

it("registers deliberate native routes under the authored scenario catalogue keys", () => {
  for (const [id, recipe] of Object.entries(shellCOverrides)) {
    const scenario = phoneCase(id);
    if ("unavailable" in recipe) {
      expect(() => planPhone(scenario, "test-dev")).toThrow("Cannot run: " + recipe.unavailable);
      continue;
    }
    const planned = planPhone(scenario, "test-dev");
    expect(planned.link).toBe("test-dev://" + recipe.route);
    expect(planned.witness).toEqual(recipe.witness);
    if (recipe.rules) expect(decodeRules(recipe.rules)).toEqual(recipe.rules);
    else if (recipe.rules === null) expect(planned.scenario.rules).toBeUndefined();
    if (recipe.setup) expect(planned.scenario.setup).toBe(recipe.setup);
  }
});

it("a busy Rules save holds the mutating call on the seeded Rules route", () => {
  const output = planPhone(phoneCase("phone.rules.saving"), "test-dev");
  expect(output.scenario.rules?.at(-1)).toMatchObject({
    match: { method: "kin.memory.saveRules" },
    action: { kind: "hang" },
  });
  expect(output.steps.at(-1)).toEqual({ do: "tap", target: 'label="Save rules"' });
  expect(output.witness).toEqual({ text: "Saving…", inViewport: true });
});

it("requires the pending pin target to be visibly disabled", () => {
  const { witness } = planPhone(phoneCase("phone.pin-to-chat.pinning"), "test-dev");
  expect(witness).toEqual({
    text: "Chief of staff",
    type: "Button",
    enabled: false,
    inViewport: true,
  });
});
