import type { SimScenario } from "../types.ts";
import { overrides as shared, type PhoneOverride, type PhoneStep } from "./overrides/chat-shell.ts";
import { messagesMoneyOverride } from "./overrides/messages-money.ts";
import { overrides as shellA } from "./overrides/shell-a.ts";
import { shellBOverrides } from "./overrides/shell-b.ts";
import { shellCOverrides } from "./overrides/shell-c.ts";
import type { PhoneWitness } from "./witness.ts";

const overrides = {
  ...shared,
  ...shellA,
  ...shellBOverrides,
  ...shellCOverrides,
};

const getOverride = (scenario: SimScenario) =>
  messagesMoneyOverride(scenario) ??
  (scenario.covers.length === 1
    ? overrides[scenario.covers[0] as keyof typeof overrides]
    : undefined);

export function phoneRole(scenario: SimScenario) {
  const override = getOverride(scenario);
  return (override && "route" in override ? override.as : undefined) ?? scenario.as;
}

type Recipe = Extract<PhoneOverride, { route: string }>;

const webSelector =
  /^(?:css[:=]|xpath[:=]|internal:|text:|contains:|prefix:|role:|role\s*=[a-z]+(?:\[|:)|(?:button|combobox|heading|link|menuitem|option|partial|searchbox|status|switch|textbox|key|sim)=|(?:button|link|option|busy|frame|broken-image|image|dialog-button|sim|browser):|narrow section picker$|\[[\w-]+[=~^$|*]?|[.#][\w-]+(?:[.# >+~:]|$))/;

function requireNativeTarget(target: string, source: string) {
  if (
    webSelector.test(target) ||
    /^[a-z][\w-]*(?:\[[\w-]+[=\]]|[#.][\w-]+(?=[:\s[#.]|$)|\s+>\s+|:(?:has|is|not|text|visible|nth-child)(?:\(|$))/i.test(
      target,
    ) ||
    /^[^"']+ >> /.test(target) ||
    /^[^"']+ › /.test(target)
  )
    throw new Error(
      `Cannot run: ${source} uses web-only selector ${JSON.stringify(target)}; use native accessibility labels or a phone override`,
    );
}

function requireNativeWitness(witness: PhoneWitness) {
  if ("text" in witness) requireNativeTarget(witness.text, "phone witness");
  for (const item of witness.alongside ?? []) requireNativeWitness(item);
}

export function planPhone(
  scenario: SimScenario,
  scheme: string,
): {
  readonly scenario: SimScenario;
  readonly witness: PhoneWitness;
  readonly link: string;
  readonly startWithShelfClosed: boolean;
  readonly freshJoin: boolean;
  readonly steps: ReadonlyArray<PhoneStep>;
  readonly withoutPairing: boolean;
  readonly resolveRoute: Recipe["resolveRoute"];
  readonly afterSteps: Recipe["afterSteps"];
  readonly ruleHits: Recipe["ruleHits"];
} {
  const override = getOverride(scenario);
  if (override && "unavailable" in override) throw new Error(`Cannot run: ${override.unavailable}`);
  const raw = override?.route ?? scenario.open.phone;
  const prefix = `${scheme}://`;
  const route = raw?.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  if (!route) throw new Error("No phone route");
  if (
    !/^(?:kin(?:[/?]|$)|settings[/?]|connections\/new(?:[/?]|$))/.test(route) ||
    /\s|·|→|:\/\//.test(route) ||
    /^(?:kin\/join|connections\/new)\?/.test(route)
  ) {
    throw new Error(
      "No executable native deep link or approved route override; scenario provides prose instructions",
    );
  }
  const settle = override?.settle ?? scenario.settle;
  const witness =
    override?.witness ??
    (typeof settle === "object" && "text" in settle ? { text: settle.text } : null);
  if (!witness) throw new Error("No scenario-specific on-screen witness");
  if (
    override === undefined &&
    scenario.steps === undefined &&
    [scenario.webProof?.before, scenario.webProof?.steps, scenario.webProof?.after].some(
      (actions) =>
        actions?.some((step) => step.do === "tap" || step.do === "type" || step.do === "files"),
    )
  )
    throw new Error(
      "Cannot run: the interaction only has web steps; declare native steps or a phone override",
    );
  const steps = override?.steps ?? scenario.steps ?? [];
  for (const [index, step] of steps.entries()) {
    if (step.target !== undefined) requireNativeTarget(step.target, `phone step ${index + 1}`);
  }
  if (typeof settle === "object" && "text" in settle)
    requireNativeTarget(settle.text, "phone settle");
  requireNativeWitness(witness);
  const link = prefix + route;
  const as = phoneRole(scenario);
  const freshJoin = override?.freshJoin === true;
  if (freshJoin && as === "owner")
    throw new Error("A fresh team join requires a non-owner seed role");
  const { setup: authoredSetup, rules: authoredRules, ...authored } = scenario;
  const setup = override?.setup === undefined ? authoredSetup : override.setup;
  const rules = override?.rules === undefined ? authoredRules : override.rules;
  return {
    scenario: {
      ...authored,
      as,
      ...(setup ? { setup } : {}),
      ...(rules ? { rules } : {}),
      ...(override?.motion === undefined ? {} : { motion: override.motion }),
      settle,
    },
    witness,
    link,
    freshJoin,
    withoutPairing: override?.withoutPairing === true,
    steps,
    resolveRoute: override?.resolveRoute,
    afterSteps: override?.afterSteps,
    ruleHits: override?.ruleHits,
    startWithShelfClosed: override?.startWithShelfClosed === true,
  };
}
