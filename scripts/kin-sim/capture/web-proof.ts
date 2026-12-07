import type {
  SimHandle,
  SimRule,
  SimScenario,
  SimState,
  WebAction,
  WebWitnessReceipt,
} from "../types.ts";

export const webActions = ({ steps, webProof }: SimScenario) => [
  ...(webProof?.steps ?? steps ?? []),
  ...(webProof?.narrowSteps ?? []),
  ...(webProof?.before ?? []),
  ...(webProof?.after ?? []),
];

const controlTarget = (action: WebAction) =>
  "target" in action && /^(?:sim[:=]|rule:|browser:fast-forward$)/.test(action.target ?? "");

const fixtureActionKinds = new Set<SimRule["action"]["kind"]>(["replace", "synth", "tape"]);

export const isFixtureDataRule = (rule: SimRule) => fixtureActionKinds.has(rule.action.kind);

export const fixtureDataRules = (rules: ReadonlyArray<SimRule>): ReadonlyArray<SimRule> =>
  rules.filter(isFixtureDataRule);

export const hasFaultRules = (rules: ReadonlyArray<SimRule>) =>
  rules.some((rule) => !isFixtureDataRule(rule));

export const hasInteractiveShaping = (
  scenario: SimScenario,
  setupState?: Pick<SimState, "clock" | "offlineUntil" | "clientNetwork"> & {
    readonly httpRules?: ReadonlyArray<unknown>;
  },
) => {
  const proof = scenario.webProof;
  return (
    (setupState?.httpRules?.length ?? 0) > 0 ||
    setupState?.clientNetwork?.offline === true ||
    (setupState?.offlineUntil !== null && setupState?.offlineUntil !== undefined) ||
    (setupState?.clock.scale !== undefined && setupState.clock.scale !== 1) ||
    scenario.tape !== undefined ||
    (scenario.clock !== undefined && scenario.clock !== 1) ||
    proof?.setupAfter !== undefined ||
    proof?.afterPaint !== undefined ||
    proof?.afterSteps !== undefined ||
    proof?.offlineReload !== undefined ||
    proof?.beforeNavigation !== undefined ||
    proof?.preparePage !== undefined ||
    webActions(scenario).some(controlTarget)
  );
};

export const hasDeclaredShaping = (scenario: SimScenario) => {
  const proof = scenario.webProof;
  return (
    !!scenario.rules?.length ||
    scenario.tape !== undefined ||
    scenario.clock !== undefined ||
    scenario.at !== undefined ||
    scenario.timeZone !== undefined ||
    proof?.setupAfter !== undefined ||
    proof?.afterPaint !== undefined ||
    proof?.afterSteps !== undefined ||
    proof?.offlineReload !== undefined ||
    proof?.beforeNavigation !== undefined ||
    proof?.preparePage !== undefined ||
    !!proof?.expectedRules?.length ||
    webActions(scenario).some(controlTarget)
  );
};

export const hasInteraction = (steps: ReadonlyArray<WebAction>) =>
  steps.some((step) =>
    step.do === "scroll"
      ? step.value !== undefined || step.target === undefined
      : ["tap", "type", "files", "reload", "resize"].includes(step.do),
  );

export function webProofKind(
  scenario: SimScenario,
  steps: ReadonlyArray<WebAction>,
  setupShaped = false,
): NonNullable<WebWitnessReceipt["kind"]> {
  if (scenario.webStateProof?.kind === "ordinary-state") return "ordinary-state";
  if (setupShaped || hasDeclaredShaping(scenario)) return "differential";
  return hasInteraction(steps) ? "interaction-only" : "ordinary-state";
}

export const needsWebReplay = (scenario: SimScenario) =>
  scenario.webStateProof?.kind === "ordinary-state"
    ? scenario.webStateProof.contrast !== undefined
    : scenario.setup !== undefined ||
      scenario.webProof?.preparePage !== undefined ||
      webActions(scenario).some(
        (step) =>
          step.do !== "check" &&
          !("target" in step && /^(?:sim[:=]|rule:)/.test(step.target ?? "")),
      );

const shapingMembers = new Set<keyof SimHandle>([
  "control",
  "setRules",
  "addRule",
  "removeRule",
  "recordTape",
  "stopTape",
  "loadTape",
  "unloadTape",
  "clock",
  "drop",
  "offline",
  "online",
  "inject",
]);

export function observeSetup(sim: SimHandle) {
  let shaped = false;
  const monitored: SimHandle = new Proxy(sim, {
    get(target, key: keyof SimHandle) {
      // HTTP and device shaping helpers use the panel address instead of a SimHandle method.
      if (shapingMembers.has(key)) shaped = true;
      return target[key];
    },
  });
  return { sim: monitored, shaped: () => shaped };
}

export function webReceiptStatus(
  receipt: WebWitnessReceipt | undefined,
): "accepted" | "shown" | undefined {
  if (!receipt) return;
  const { kind, base, unbranded, rulesOff, beforeSteps, contrast, rulesOffReason } = receipt;
  if (unbranded !== "rejected") return;
  switch (kind) {
    case "interaction-only":
      return rulesOff === "not-applicable" && !!rulesOffReason && beforeSteps === "rejected"
        ? "accepted"
        : undefined;
    case "ordinary-state":
      if (contrast === "rejected") return "accepted";
      if (contrast === "accepted" && receipt.nonSpecific === true) return "shown";
      if (contrast === "not-applicable" && !!receipt.contrastReason) return "shown";
      return;
    case "differential":
      if (base !== "rejected") return;
      if (rulesOff === "rejected" || rulesOff === "same-as-base") return "accepted";
      if (rulesOff === "not-applicable" && !!rulesOffReason && beforeSteps === "rejected")
        return "accepted";
      return;
    case undefined:
      // Before proof kinds, acceptance already went through the runner's legacy control gate.
      return base === "rejected" && rulesOff !== "accepted" && rulesOff !== "inconclusive"
        ? "accepted"
        : undefined;
  }
}
