import type { SimScenario } from "../types.ts";
import { adoptedMotion, reviewScenarios } from "./scenarios.ts";

export const webMarks = new Set(
  [...adoptedMotion, ...reviewScenarios.filter(({ open }) => open.web).map(({ id }) => id)].filter(
    (id) => id !== "chat-messages.phone-message-actions",
  ),
);

export function planMotion(scenario: SimScenario, width: number) {
  let original = scenario.webProof;
  let setup = scenario.setup;
  let open = scenario.open;
  // The review asks for the same owner pose for all marks; the original recipe is still lead-only.
  const as = scenario.id === "chat-shell.list-new-person" ? "owner" : scenario.as;
  if (as !== "owner" || !scenario.open.web || !webMarks.has(scenario.id))
    throw new Error(`Not an owner web motion mark: ${scenario.id}`);
  const before = original?.before ?? [];
  const after = original?.after ?? [];
  const poseSteps = [
    ...((width === 390 ? original?.narrowSteps : undefined) ??
      original?.steps ??
      scenario.steps ??
      []),
  ];
  if (scenario.id === "review.motion.switch-tasks") {
    const switchToTasks = { do: "tap", target: 'css:nav a[data-kin-destination="tasks"]' } as const;
    poseSteps.splice(
      0,
      poseSteps.length,
      ...(width === 390 ? [{ do: "tap", target: "role:button:Toggle main sidebar" } as const] : []),
      switchToTasks,
    );
  }
  if (scenario.id === "chat-messages.visual-full-screen")
    poseSteps.unshift({
      do: "wait",
      target: "frame:Press pickup timeline",
      value: "Thursday at the workshop",
    });
  if (scenario.id === "other.agent-sheet.ready") {
    open = { ...open, web: "chat:chief" };
    poseSteps.splice(0, 1);
  }
  if (scenario.id === "other.group-sheet.ready")
    poseSteps[0] = {
      do: "tap",
      target: 'css:a[data-active]:has-text("Winter catalogue workshop")',
    };
  if (scenario.id === "other.waiting.full-card")
    poseSteps[0] = {
      do: "tap",
      target: 'css:button[aria-expanded="false"]:has-text("Waiting on you")',
    };
  if (scenario.id === "chat-shell.chat-earlier-available") {
    // Make this a real activation, not scrollIntoView (which does not dispatch an input).
    // Observe the spinner without a race against the isolated host's fast page response.
    const id = "review-history-pending";
    setup = async (sim) => {
      const route = await scenario.setup?.(sim);
      await sim.addRule({ id, match: { method: "kin.chat.history" }, action: { kind: "hang" } });
      return route;
    };
    original = {
      ...original,
      witness: [{ target: "text:Loading earlier messages…" }],
      narrowWitness: [{ target: "text:Loading earlier messages…" }],
      expectedRules: [...(original?.expectedRules ?? []), id],
      steady: false,
    };
    poseSteps.push({ do: "tap", target: "role:button:Load earlier" });
  }
  const steps = [...before, ...poseSteps, ...after];
  const index = steps.findLastIndex(
    (step) => step.do === "tap" || (step.do === "scroll" && Number.isFinite(Number(step.value))),
  );
  const action = steps[index];
  if (!action || !("target" in action) || !action.target)
    throw new Error(`No reviewable motion input: ${scenario.id}`);
  if (index < before.length || index >= before.length + poseSteps.length)
    throw new Error(`Put the primary action in pose steps: ${scenario.id}`);
  const id = scenario.id.startsWith("review.motion.")
    ? scenario.id
    : `review.motion.${scenario.id}`;
  const main: SimScenario = {
    ...scenario,
    id,
    as,
    open,
    ...(setup ? { setup } : {}),
    webProof: {
      ...original,
      narrowSteps: poseSteps,
      steps: poseSteps,
      preparePage: async (page) => {
        await page.waitForFunction(() => document.title === "Avalon Flow");
        await original?.preparePage?.(page);
        await page.evaluate((focus) => (Reflect.get(window, "kinSimMotion").focus = focus), index);
      },
    },
  };
  return { main, before, poseSteps, index, action: { ...action, target: action.target } };
}
