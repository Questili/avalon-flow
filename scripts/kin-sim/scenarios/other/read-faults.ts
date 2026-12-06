import { faultMatrix } from "../../faults/index.ts";
import type { SimRule, SimScenario } from "./types.local.ts";

const personMessages = {
  refused: "You cannot read this part of the studio.",
  invalid: "This studio is missing a required setting.",
};

export const faultKinds = [
  "busy",
  "changed",
  "gone",
  "invalid",
  "offline",
  "refused",
  "refused-device",
] as const;
export type FaultKind = (typeof faultKinds)[number];
const reasons = {
  busy: "unavailable",
  changed: "conflict",
  gone: "not_found",
  invalid: "invalid_state",
  refused: "not_allowed",
} as const;
const matrix = faultMatrix();
const fault = (method: string, kind: string): SimRule => {
  const rule = matrix[method]?.find((rule) => rule.id === `fault.${method}.${kind}`);
  if (rule === undefined || rule.action.kind === "drop")
    throw new Error(`No ${kind} for ${method}`);
  return { ...rule, action: rule.action };
};
export const hang = (method: string) => fault(method, "hang");
export const webFaultText = (kind: FaultKind, what: string) => {
  switch (kind) {
    case "busy":
      return `${what}. Avalon Flow isn't answering right now. Try again in a moment.`;
    case "offline":
      return `${what}. Check your connection to the server and try again.`;
    case "changed":
      return "This changed while you were looking at it. Here is the latest, so check it and try again.";
    case "gone":
      return "That isn't there any more.";
    case "refused-device":
      return "This device isn't allowed to do that.";
    default:
      return personMessages[kind];
  }
};
export function readFault(method: string, kind: FaultKind): SimRule {
  if (kind === "offline") return fault(method, "defect");
  if (kind === "refused-device") return fault(method, "EnvironmentAuthorizationError");
  const base = fault(method, "KinChatError");
  return {
    ...base,
    id: `${base.id}.${kind}`,
    action: {
      kind: "fail",
      error: {
        _tag: "KinChatError",
        reason: reasons[kind],
        message:
          kind === "invalid" || kind === "refused"
            ? personMessages[kind]
            : "The studio could not complete this read.",
      },
    },
  };
}
export function failedRead(
  kind: FaultKind,
  options: {
    readonly id: string;
    readonly screen: string;
    readonly method: string;
    readonly what: string;
    readonly open: SimScenario["open"];
    readonly catalogue: string;
    readonly as?: SimScenario["as"];
  },
): SimScenario {
  return {
    id: `other.${options.id}.${kind}`,
    title: `${options.screen}: ${kind}`,
    covers: [`${options.catalogue}.${kind}`],
    as: options.as ?? "owner",
    open: options.open,
    rules: [readFault(options.method, kind)],
    settle: { text: webFaultText(kind, options.what) },
  };
}
