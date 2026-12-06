import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride, PhoneStep } from "../chat-shell.ts";

export type Recipe = Extract<PhoneOverride, { route: string }>;
export const org = "kin/{environmentId}/{orgId}";
export const agents = org + "/agents";
export const chief = org + "/chats/{chiefChat}";
export const agent = org + "/leads/{chiefAgent}";
export const finance = org + "/leads/{financeAgent}";
export const company = org + "/company";
export const bills = org + "/bills";
export const recipe = (
  route: string,
  witness: string | PhoneWitness,
  options: Omit<Recipe, "route" | "witness"> = {},
): Recipe => ({
  route,
  witness:
    typeof witness === "string"
      ? { text: witness, inViewport: true }
      : { inViewport: true, ...witness },
  ...options,
});
export const tap = (label: string) =>
  ({ do: "tap", target: `label=${JSON.stringify(label)}` }) as const;
export const tapBelow = (label: string, heading: string) =>
  ({ do: "tap", target: `ax-below:${JSON.stringify([label, heading])}` }) as const;
export const tapWithin = (label: string, group: string) =>
  ({ do: "tap", target: `ax-within:${JSON.stringify([label, group])}` }) as const;
export const tapLabel = (label: string) => ({ do: "tap", target: `ax-contains:${label}` }) as const;
export const scrollToLabel = (label: string, direction = 1) =>
  ({ do: "scroll", target: tapLabel(label).target, value: String(340 * direction) }) as const;
export const findText = (target: string) => ({ do: "find-text", target }) as const;
export const waitFor = (target: string) => ({ do: "wait", target }) as const;
export const scrollTo = (label: string, direction = 1) =>
  ({ do: "scroll", target: tap(label).target, value: String(direction) }) as const;
export const type = (label: string, value: string) =>
  ({ do: "type", target: `editable=true ${tap(label).target}`, value }) as const;
export const steps = (...items: ReadonlyArray<PhoneStep>) => items;
export const failureWords = {
  offline: "Check your connection to the server and try again.",
  busy: "Avalon Flow isn't answering right now. Try again in a moment.",
  "device-refused": "This device isn't allowed to do that.",
  "not-allowed": "You can't do that here.",
  gone: "That isn't there any more.",
  conflict: "This changed while you were looking at it.",
  invalid: "Check the details and try again.",
} as const;
export function failures(
  prefix: string,
  route: string,
  options?: Omit<Recipe, "route" | "witness">,
) {
  return Object.fromEntries(
    Object.entries(failureWords).map(([key, words]) => [
      prefix + key,
      recipe(route, words, options),
    ]),
  );
}

export function nativeChatLink(link: string, path: string) {
  const match = /^\/kin\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)(\?[^#]*)?$/.exec(path);
  if (!match) throw new Error("Expected a seeded web chat path");
  const [, environment, company, id, query] = match;
  return `${new URL(link).protocol}//kin/${environment}/${company}/chats/${id}${query ?? ""}`;
}
