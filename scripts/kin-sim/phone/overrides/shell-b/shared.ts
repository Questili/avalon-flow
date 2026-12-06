import { KinAccessMeResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle, SimScenario, Step } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";

export type Recipe = Extract<PhoneOverride, { route: string }>;
export type Recipes = Readonly<Record<string, PhoneOverride>>;

export const company = "kin/{environmentId}/{orgId}";
export const malformedHost = "kin/%20/{orgId}";

export const tap = (label: string): Step => ({
  do: "tap",
  target: `label=${JSON.stringify(label)}`,
});
export const type = (label: string, value: string): Step => ({
  do: "type",
  target: `label=${JSON.stringify(label)}`,
  value,
});
export const scrollTo = (label: string): Step => ({
  do: "scroll",
  target: `label=${JSON.stringify(label)}`,
});
export const wait = (label: string): Step => ({ do: "wait", target: label });

export const shot = (
  route: string,
  text: string,
  extras: Partial<Omit<Recipe, "route">> = {},
): Recipe => ({
  route,
  steps: [],
  settle: { ms: 0 },
  ...extras,
  witness: { inViewport: true, ...(extras.witness ?? { text }) },
});

export const unavailable = (reason: string): PhoneOverride => ({ unavailable: reason });

export const area = (name: string, recipes: Recipes): Recipes =>
  Object.fromEntries(
    Object.entries(recipes).map(([key, value]) => [`phone.${name}.${key}`, value]),
  );

const failureWords = {
  offline: "Check your connection to the server",
  busy: "isn't answering right now",
  "device-refused": "This device isn't allowed to do that",
  "not-allowed": "You can't do that here",
  gone: "That isn't there any more",
  conflict: "This changed while you were looking at it",
  invalid: "Check the details and try again",
};

export function failureFamily(
  base: string,
  build: (text: string, kind: keyof typeof failureWords) => PhoneOverride,
): Recipes {
  return Object.fromEntries(
    Object.entries(failureWords).map(([kind, text]) => [
      `${base}-failed-${kind}`,
      build(text, kind as keyof typeof failureWords),
    ]),
  );
}

export const setupOffline: NonNullable<SimScenario["setup"]> = async (sim) => {
  await sim.offline(120_000);
  await sim.drop();
};

const decodeAccess = Schema.decodeUnknownSync(KinAccessMeResult);
export const ownerAccess = async (sim: SimHandle) =>
  decodeAccess(await sim.rpc("owner", "kin.access.me"));
export const unsetCountry = async (sim: SimHandle) => {
  const access = await ownerAccess(sim);
  await sim.addRule(replace("kin.access.me", { ...access, country: null, countryNeeded: true }));
};
