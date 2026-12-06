// @effect-diagnostics nodeBuiltinImport:off -- reads the authored scenario inventory.
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { listScenarios } from "../../../core/scenarios.ts";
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

const screens = (
  "home intro invite invite-link list-banner marketing marketing-list next-step notes-versions " +
  "notification page-fold payment pin-to-chat pins plain-sheet push-watch qr-code receipt-sheet " +
  "rules scroll-to-end section-switch sections sender-address since-looked status-chip subscriptions " +
  "tab this-phone time-zone touch-form update waiting waiting-ask waiting-banner waiting-sheet " +
  "waits-for watch-line watches"
).split(" ");

it("accounts for every authored scenario in the shell-c assignment", async () => {
  const root = NodePath.join(import.meta.dirname, "../../../scenarios/chat-shell/phone");
  const authored = await Promise.all(
    screens.map((screen) => listScenarios(NodePath.join(root, screen))),
  );
  const assigned = authored.flat().map(({ scenario }) => scenario.covers[0]);
  expect(assigned).toHaveLength(202);
  expect(Object.keys(shellCOverrides).sort()).toEqual(assigned.toSorted());
});

it("keeps the first-run welcome unpaired but opens normal scenarios under a real fixture grant", () => {
  const unpaired = planPhone(phoneCase("phone.home.welcome-first-run"), "test-dev");
  expect(unpaired.withoutPairing).toBe(true);
  expect(unpaired.link).toBe("test-dev://kin");
  expect(unpaired.witness).toMatchObject({ text: "I have a join link", type: "Button" });
  expect(planPhone(phoneCase("phone.home.docked"), "test-dev").withoutPairing).toBe(false);
});

it("does not remove the invoice before reaching the ready payment sheet", () => {
  const recipe = planPhone(phoneCase("phone.payment.gone-after-load"), "test-dev");
  expect(recipe.steps.at(-1)).toEqual({ do: "wait", target: "Amount received" });
  expect(recipe.afterSteps).toBeTypeOf("function");
  expect(recipe.ruleHits).toEqual(["shell-c:kin.work.get:fail"]);
});
