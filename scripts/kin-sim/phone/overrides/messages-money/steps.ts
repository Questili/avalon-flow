import type { PhoneStep } from "../chat-shell.ts";
import type { SimScenario } from "../../../types.ts";
import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride } from "../chat-shell.ts";

export const root = "kin/{environmentId}/{orgId}";
export const chief = `${root}/chats/{chiefChat}`;
export const finance = `${root}/chats/{financeChat}`;

export const exact = (label: string) => `label=${JSON.stringify(label)}`;
export const contains = (label: string) => `ax-contains:${label}`;
export const tap = (label: string): PhoneStep => ({ do: "tap", target: exact(label) });
export const confirm = (title: string, button: string): PhoneStep => ({
  do: "tap",
  target: `ax-dialog-button:${title}|${button}`,
});
export const hold = (label: string): PhoneStep => ({ do: "longpress", target: contains(label) });
export const reveal = (label: string): readonly PhoneStep[] => [
  { do: "scroll", target: contains(label) },
  { do: "tap", target: contains(label) },
];
export const type = (label: string, value: string): PhoneStep => ({
  do: "type",
  target: `${exact(label)} editable=true`,
  value,
});

export const textWait = (target: string): PhoneStep => ({ do: "wait", target });

export function recipe(
  route: string,
  witness: string | PhoneWitness,
  steps: readonly PhoneStep[] = [],
): Extract<PhoneOverride, { route: string }> {
  return {
    route,
    witness: { inViewport: true, ...(typeof witness === "string" ? { text: witness } : witness) },
    steps,
    settle: "idle",
  };
}

export const button = (text: string) => ({ text, type: "Button" });
export const held = (text: string) => ({ ...button(text), enabled: false });

export type RecipeView = {
  readonly route: string;
  readonly steps?: readonly PhoneStep[];
  readonly witness?: string | PhoneWitness;
};

export const view = (
  route: string,
  steps?: readonly PhoneStep[],
  witness?: string | PhoneWitness,
): RecipeView => ({
  route,
  ...(steps === undefined ? {} : { steps }),
  ...(witness === undefined ? {} : { witness }),
});

export const moneyTab = [tap("Money")];
export const moreMoney = [...moneyTab, ...reveal("Statements, bank alerts, rates and more")];
export const moneyView = (steps: readonly PhoneStep[], witness?: string | PhoneWitness) =>
  view("kin", steps, witness);

export function authoredRecipe(scenario: SimScenario, page: RecipeView): PhoneOverride | undefined {
  const witness =
    page.witness ??
    (typeof scenario.settle === "object" && "text" in scenario.settle
      ? scenario.settle.text
      : undefined);
  if (witness === undefined) return undefined;
  return recipe(page.route, witness, page.steps ?? authoredSteps(scenario));
}

export const authoredSteps = (scenario: SimScenario): readonly PhoneStep[] =>
  (scenario.steps ?? []).map((step) =>
    (step.do === "tap" || step.do === "type") && step.target !== undefined
      ? step.do === "type"
        ? { ...step, target: `${exact(step.target)} editable=true` }
        : { ...step, target: exact(step.target) }
      : step,
  );
