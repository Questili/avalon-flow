import * as Schema from "effect/Schema";
import type { SimHandle, SimRule, SimScenario, Step } from "../types.ts";
import type { PhoneWitness } from "./witness.ts";
import type { PhonePlatform } from "./platform.ts";

export type PhoneStep =
  | Step
  | { readonly do: "longpress"; readonly target: string; readonly ms?: number }
  | { readonly do: "find-text"; readonly target: string }
  | { readonly do: "offline"; readonly ms: number; readonly target?: undefined };

type PhoneOverride =
  | {
      readonly route: string;
      readonly witness: PhoneWitness;
      readonly android?:
        | {
            readonly witness: PhoneWitness;
            readonly rules?: readonly SimRule[];
            readonly ruleHits?: readonly string[];
          }
        | { readonly unavailable: string };
      readonly withoutPairing?: true;
      readonly steps?: ReadonlyArray<PhoneStep>;
      readonly resolveRoute?: (sim: SimHandle, route: string) => Promise<string>;
      readonly afterSteps?: (sim: SimHandle) => Promise<void>;
      readonly ruleHits?: ReadonlyArray<string>;
      readonly settle?: SimScenario["settle"];
      readonly setup?: SimScenario["setup"] | null;
      readonly as?: SimScenario["as"];
      readonly rules?: SimScenario["rules"] | null;
      readonly motion?: boolean;
      readonly startWithShelfClosed?: true;
      readonly freshJoin?: true;
    }
  | { readonly unavailable: string };

const getOverride = (_scenario: SimScenario): PhoneOverride | undefined => undefined;

export function phoneRole(scenario: SimScenario) {
  const override = getOverride(scenario);
  return (override && "route" in override ? override.as : undefined) ?? scenario.as;
}

type Recipe = Extract<PhoneOverride, { route: string }>;

const webSelector =
  /^(?:css[:=]|xpath[:=]|internal:|text:|contains:|prefix:|role:|role\s*=[a-z]+(?:\[|:)|(?:button|combobox|heading|link|menuitem|option|partial|searchbox|status|switch|textbox|key|sim)=|(?:button|link|option|busy|frame|broken-image|image|dialog-button|sim|browser):|narrow section picker$|\[[\w-]+[=~^$|*]?|[.#][\w-]+(?:[.# >+~:]|$))/;

function requireNativeTarget(
  target: string,
  source: string,
  unavailable: (reason: string) => never,
) {
  if (
    webSelector.test(target) ||
    /^[a-z][\w-]*(?:\[[\w-]+[=\]]|[#.][\w-]+(?=[:\s[#.]|$)|\s+>\s+|:(?:has|is|not|text|visible|nth-child)(?:\(|$))/i.test(
      target,
    ) ||
    /^[^"']+ >> /.test(target) ||
    /^[^"']+ › /.test(target)
  )
    unavailable(
      `Cannot run: ${source} uses web-only selector ${JSON.stringify(target)}; use native accessibility labels or a phone override`,
    );
}

function requireNativeWitness(witness: PhoneWitness, unavailable: (reason: string) => never) {
  if ("text" in witness) requireNativeTarget(witness.text, "phone witness", unavailable);
  for (const item of witness.alongside ?? []) requireNativeWitness(item, unavailable);
}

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
  const unavailable = (reason: string): never => {
    if (platform === "android") refuse(reason);
    throw new Error(reason);
  };
  const override = getOverride(scenario);
  if (override && "unavailable" in override)
    return unavailable(`Cannot run: ${override.unavailable}`);
  const raw = override?.route ?? scenario.open.phone;
  const prefix = `${scheme}://`;
  const route = raw?.startsWith(prefix) ? raw.slice(prefix.length) : raw;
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
  if (android && "unavailable" in android) return unavailable(android.unavailable);
  const witness =
    android?.witness ??
    override?.witness ??
    (typeof settle === "object" && "text" in settle ? { text: settle.text } : null);
  if (!witness) return unavailable("No scenario-specific on-screen witness");
  if (
    override === undefined &&
    scenario.steps === undefined &&
    [scenario.webProof?.before, scenario.webProof?.steps, scenario.webProof?.after].some(
      (actions) =>
        actions?.some((step) => step.do === "tap" || step.do === "type" || step.do === "files"),
    )
  )
    return unavailable(
      "Cannot run: the interaction only has web steps; declare native steps or a phone override",
    );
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
  for (const [index, step] of steps.entries()) {
    if (step.target !== undefined)
      requireNativeTarget(step.target, `phone step ${index + 1}`, unavailable);
  }
  if (typeof settle === "object" && "text" in settle)
    requireNativeTarget(settle.text, "phone settle", unavailable);
  requireNativeWitness(witness, unavailable);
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
