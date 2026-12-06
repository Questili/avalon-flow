import * as Schema from "effect/Schema";
import type { SimScenario } from "../types.ts";
import { overrides as shared, type PhoneOverride, type PhoneStep } from "./overrides/chat-shell.ts";
import { messagesMoneyOverride } from "./overrides/messages-money.ts";
import { overrides as shellA } from "./overrides/shell-a.ts";
import { shellBOverrides } from "./overrides/shell-b.ts";
import { shellCOverrides } from "./overrides/shell-c.ts";
import type { PhoneWitness } from "./witness.ts";
import type { PhonePlatform } from "./platform.ts";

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

export class PhoneRecipeRefusal extends Schema.TaggedError<PhoneRecipeRefusal>()(
  "PhoneRecipeRefusal",
  { message: Schema.String },
) {}

function refuse(message: string): never {
  throw new PhoneRecipeRefusal({ message });
}

function checkAndroidWitness(witness: PhoneWitness) {
  if (witness.expanded !== undefined)
    refuse("Android AX does not expose the required expanded state");
  if (witness.type === "Alert") refuse("The recipe requires the iOS AX Alert role for its dialog");
  if ("id" in witness && witness.id.startsWith("workspace-tab-") && witness.value !== undefined)
    refuse("Android Compose tabs do not expose the iOS tab ID and badge value");
  if (witness.rendered?.component === "KinFitted")
    refuse("The Android measuring tree has no measurable KinFitted avatar host for this witness");
  for (const other of witness.alongside ?? []) checkAndroidWitness(other);
}

export function planPhone(
  scenario: SimScenario,
  scheme: string,
  platform: PhonePlatform = "ios",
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
  if (override && "unavailable" in override) refuse(`Cannot run: ${override.unavailable}`);
  const raw = override?.route ?? scenario.open.phone;
  const prefix = `${scheme}://`;
  const route = raw?.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const unavailable = (reason: string): never => {
    if (platform === "android") refuse(reason);
    throw new Error(reason);
  };
  if (!route) return unavailable("No phone route");
  if (
    !/^(?:kin(?:[/?]|$)|settings[/?]|connections\/new(?:[/?]|$))/.test(route) ||
    /\s|·|→|:\/\//.test(route) ||
    /^(?:kin\/join|connections\/new)\?/.test(route)
  ) {
    return unavailable(
      "No executable native deep link or approved route override; scenario provides prose instructions",
    );
  }
  const settle = override?.settle ?? scenario.settle;
  const android = platform === "android" ? override?.android : undefined;
  const witness =
    android?.witness ??
    override?.witness ??
    (typeof settle === "object" && "text" in settle ? { text: settle.text } : null);
  if (!witness) return unavailable("No scenario-specific on-screen witness");
  const steps = override?.steps ?? scenario.steps ?? [];
  if (platform === "android") {
    if (scenario.at || scenario.timeZone || scenario.locale)
      refuse("Android has no fixture clock or locale adapter for this recipe");
    if (override?.startWithShelfClosed)
      refuse("Android AX cannot verify the initial collapsed shelf");
    if (steps.some((step) => step.target?.startsWith("css:")))
      refuse("A web CSS selector has no Android device equivalent");
    checkAndroidWitness(witness);
  }
  const link = prefix + route;
  const as = phoneRole(scenario);
  const freshJoin = override?.freshJoin === true;
  if (freshJoin && as === "owner")
    throw new Error("A fresh team join requires a non-owner seed role");
  const { setup: authoredSetup, rules: authoredRules, ...authored } = scenario;
  const setup = override?.setup === undefined ? authoredSetup : override.setup;
  const rules = android?.rules ?? (override?.rules === undefined ? authoredRules : override.rules);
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
    ruleHits: android?.ruleHits ?? override?.ruleHits,
    startWithShelfClosed: override?.startWithShelfClosed === true,
  };
}
