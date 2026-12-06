import type { KinChatError } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";

export const roles = ["owner", "co-owner", "lead", "teammate"] as const;
export const ownerRoles = ["owner", "co-owner"] as const;
export const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };

type Role = SimScenario["as"];
type Step = NonNullable<SimScenario["steps"]>[number];

export interface Proof {
  readonly roles?: ReadonlyArray<Role>;
  readonly visible?: ReadonlyArray<string>;
  readonly hidden?: ReadonlyArray<string>;
  readonly selector?: string;
  readonly disabled?: ReadonlyArray<string>;
  readonly scroll?: string;
  readonly retry?: boolean;
  readonly ruleHit?: string;
}

export interface ScheduledScenario extends SimScenario {
  readonly proof?: Proof;
}

export function scene({
  id,
  as = "owner",
  ...rest
}: Omit<ScheduledScenario, "as"> & { readonly as?: Role }): ScheduledScenario {
  return { id: `scheduled.${id}`, as, ...rest };
}

export const text = (value: string) => ({ text: value });
export const moment = { ms: 450 };
export const tap = (target: string): Step => ({ do: "tap", target });
export const fill = (target: string, value: string): Step => ({ do: "type", target, value });

export const rule = (method: string, action: SimRule["action"], id = method): SimRule => ({
  id,
  match: { method },
  action,
});
export const hang = (method: string) => rule(method, { kind: "hang" });
export const replace = (method: string, value: unknown, id = method) =>
  rule(method, { kind: "replace", value }, id);
export const fail = (method: string, reason: KinChatError["reason"], message: string) =>
  rule(method, { kind: "fail", error: { _tag: "KinChatError", reason, message } });

export const listWeb = "scheduled";
export const listPhone = "kin/:environmentId/kin-default/scheduled";
export const itemId = "sim-scheduled-press";
export const itemWeb = `scheduled?item=${itemId}`;
export const itemPhone = `Home → Chats → Scheduled → Review the proof sheets`;
