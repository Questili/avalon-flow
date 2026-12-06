import type { SimRule, SimScenario, WebAction } from "../../types.ts";

const selector = /^(button|combobox|heading|link|menuitem|option|searchbox|status|textbox)=(.+)$/;

function webTarget(target: string) {
  if (target.startsWith("partial=")) return `contains:${target.slice(8)}`;
  const match = selector.exec(target);
  return match ? `role:${match[1]}:${match[2]}` : target;
}

export function upload(name: string) {
  const csv = name.endsWith(".csv");
  return Promise.resolve({
    name,
    mimeType: csv ? "text/csv" : "text/plain",
    buffer: Buffer.from(
      csv
        ? "Company,Email,Type\nSilverleaf Printworks,hello@silverleaf.example,Client\n"
        : "Starlit Archive exhibit checklist.\n",
    ),
  });
}

export function scenario(
  definition: Omit<SimScenario, "as"> & Pick<Partial<SimScenario>, "as">,
): SimScenario {
  const authored = { as: "owner", ...definition } as const;
  const { open, settle, steps, webProof } = authored;
  if (!open.web || typeof settle !== "object" || !("text" in settle)) return authored;
  return {
    ...authored,
    webProof: {
      witness: [{ target: webTarget(settle.text), scroll: true }],
      ...(steps
        ? {
            steps: steps.map((step): WebAction =>
              step.do === "type" &&
              step.target?.startsWith('css=input[type="file"]') &&
              step.value !== undefined
                ? { do: "files", target: step.target, names: [step.value] }
                : { ...step, ...(step.target ? { target: webTarget(step.target) } : {}) },
            ),
            file: upload,
          }
        : {}),
      ...webProof,
    },
  };
}

export const rule = (
  method: string,
  action: SimRule["action"],
  payloadContains?: unknown,
): SimRule => ({
  id: method + "." + action.kind,
  match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
  action,
});

export type Fault =
  | "offline"
  | "refused"
  | "refused-device"
  | "gone"
  | "changed"
  | "busy"
  | "invalid";

const hostRefusal = "This shelf is for the print team.";
const hostInvalid = "This shelf needs a different filter.";
const reasons = {
  refused: "not_allowed",
  gone: "not_found",
  changed: "conflict",
  busy: "unavailable",
  invalid: "invalid_state",
} as const;

export const failure = (method: string, fault: Fault, payload?: unknown) =>
  rule(
    method,
    fault === "offline"
      ? { kind: "defect", message: "The simulator interrupted this request." }
      : fault === "refused-device"
        ? {
            kind: "fail",
            error: {
              _tag: "EnvironmentAuthorizationError",
              requiredScope: "kin:chat",
              message: "This device cannot open this shelf.",
            },
          }
        : {
            kind: "fail",
            error: {
              _tag: "KinChatError",
              reason: reasons[fault],
              message: fault === "invalid" ? hostInvalid : hostRefusal,
            },
          },
    payload,
  );

export const failureText = (fault: Fault, what: string) =>
  ({
    offline: what + ". Check your connection to the server and try again.",
    refused: hostRefusal,
    "refused-device": "This device isn't allowed to do that.",
    gone: "That isn't there any more.",
    changed:
      "This changed while you were looking at it. Here is the latest, so check it and try again.",
    busy: what + ". Avalon Flow isn't answering right now. Try again in a moment.",
    invalid: hostInvalid,
  })[fault];

export const tap = (target: string) => ({ do: "tap", target }) as const;
export const waitFor = (target: string) => ({ do: "wait", target }) as const;
export const type = (target: string, value: string) => ({ do: "type", target, value }) as const;
export const button = (name: string) => "button=" + name;
export const status = (name: string) => "status=" + name;
