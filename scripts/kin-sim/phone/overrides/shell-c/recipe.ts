import type { SimRule, Step } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import type { PhoneWitness } from "../../witness.ts";

export const org = "kin/{environmentId}/{orgId}";
export const chief = org + "/chats/{chiefChat}";
export const waiting = "kin/waiting";
export const badOrg = "kin/%20/{orgId}";

export type PhoneRecipe = Extract<PhoneOverride, { route: string }>;
export const at = (
  route: string,
  text: string,
  bits: Omit<PhoneRecipe, "route" | "witness"> = {},
  witness: Omit<Extract<PhoneWitness, { text: string }>, "text"> = {},
): PhoneRecipe => ({ route, witness: { text, inViewport: true, ...witness }, ...bits });

export const tap = (label: string): Step => ({
  do: "tap",
  target: "label=" + JSON.stringify(label),
});
export const wait = (target: string): Step => ({ do: "wait", target });
export const scroll = (pixels: number): Step => ({ do: "scroll", value: String(pixels) });
export const fill = (label: string, value: string): Step => ({
  do: "type",
  target: "label=" + JSON.stringify(label),
  value,
});
export const rule = (method: string, action: SimRule["action"]): SimRule => ({
  id: "shell-c:" + method + ":" + action.kind,
  match: { method },
  action,
});
export const hold = (method: string) => rule(method, { kind: "hang" });
export const returnValue = (method: string, value: unknown) =>
  rule(method, { kind: "replace", value });
export const fail = (method: string, error: unknown) => rule(method, { kind: "fail", error });
export const reject = (method: string, reason: string, message: string) =>
  fail(method, { _tag: "KinChatError", reason, message });
export const noAnswer = (method: string) =>
  rule(method, { kind: "defect", message: "The simulator withheld this reply." });
export const unauthorized = (method: string) =>
  fail(method, {
    _tag: "EnvironmentAuthorizationError",
    message: "This device no longer has access.",
    requiredScope: "kin:chat",
  });

export const failures = {
  offline: [noAnswer, "Check your connection to the server and try again."],
  busy: [
    (m: string) => reject(m, "unavailable", "The host is busy."),
    "Avalon Flow isn't answering right now.",
  ],
  "device-refused": [unauthorized, "This device isn't allowed to do that."],
  "not-allowed": [
    (m: string) => reject(m, "not_allowed", "You can't do that here."),
    "You can't do that here.",
  ],
  gone: [(m: string) => reject(m, "not_found", "No matching entry."), "That isn't there any more."],
  conflict: [
    (m: string) => reject(m, "conflict", "This has changed."),
    "This changed while you were looking at it.",
  ],
  invalid: [
    (m: string) => reject(m, "invalid_state", "Check the details and try again."),
    "Check the details and try again.",
  ],
} satisfies Record<string, readonly [(method: string) => SimRule, string]>;
