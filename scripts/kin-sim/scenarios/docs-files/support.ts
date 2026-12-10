import { deviceScopeError } from "../../faults/authorization.ts";
import type { SimRule, SimScenario, WebAction } from "../../types.ts";

export function scenario({
  steps,
  webProof,
  ...definition
}: Omit<SimScenario, "as" | "steps"> &
  Pick<Partial<SimScenario>, "as"> & { readonly steps?: ReadonlyArray<WebAction> }): SimScenario {
  return { as: "owner", ...definition, webProof: { ...(steps ? { steps } : {}), ...webProof } };
}

export const chooseFile = (target: string, name: string): WebAction => ({
  do: "files",
  target,
  names: [name],
});

export const fixtureFile = async (name: string) => {
  switch (name) {
    case "Silverleaf clients.csv":
      return {
        name,
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Company,Email,Type\nSilverleaf Printworks,hello@silverleaf.example,Client\n",
        ),
      };
    case "Exhibit notes.txt":
      return {
        name,
        mimeType: "text/plain",
        buffer: Buffer.from("Starlit Archive exhibit checklist.\n"),
      };
    default:
      throw new Error(`Unknown Docs/Files upload fixture: ${name}`);
  }
};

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

const hostRefusal = "Only the owner or a co-owner can open Files for you.";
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
            error: deviceScopeError(method),
          }
        : {
            kind: "fail",
            error: {
              _tag: "KinChatError",
              reason: reasons[fault],
              message:
                fault === "busy"
                  ? "Avalon Flow is unavailable."
                  : fault === "gone"
                    ? "Avalon Flow couldn't find that file."
                    : method === "kin.docs.editSection"
                      ? "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again."
                      : hostRefusal,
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
export const button = (name: string) => "role:button:" + name;
export const status = (name: string) => "role:status:" + name;
