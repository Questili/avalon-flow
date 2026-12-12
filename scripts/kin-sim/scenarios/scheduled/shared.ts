import type { KinChatError } from "@t3tools/contracts";
import type { SimRule, SimScenario, WebAnchor } from "../../types.ts";

export const roles = ["owner", "co-owner", "lead", "teammate"] as const;
export const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };

type Role = SimScenario["as"];
type Step = NonNullable<SimScenario["steps"]>[number];

export interface Proof {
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
  proof,
  steps,
  ...rest
}: Omit<ScheduledScenario, "as"> & { readonly as?: Role }): SimScenario {
  const cues: WebAnchor[] = [
    ...(proof?.selector ? [{ target: `css=${proof.selector}`, scroll: true }] : []),
    ...(proof?.disabled ?? []).map((name) => ({
      target: name.startsWith("role:") ? name : `button:${name}`,
      disabled: true,
    })),
    ...(rest.settle !== "idle" && "text" in rest.settle
      ? [{ target: rest.settle.text, scroll: !proof?.selector && !proof?.disabled?.length }]
      : []),
  ];
  const assertions: WebAnchor[] = [
    ...(proof?.visible ?? []).map((name) => ({ target: `contains:${name}` })),
    ...(proof?.hidden ?? []).map((name) => ({ target: name, hidden: true })),
    ...(proof?.retry === undefined ? [] : [{ target: "button:Try again", hidden: !proof.retry }]),
  ];
  const after = [
    ...(proof?.scroll ? [{ do: "scroll" as const, target: proof.scroll }] : []),
    ...assertions.map((anchor) => ({ do: "check" as const, anchor })),
  ];
  const scopedList = rest.rules?.find(
    ({ match }) => match.method === "kin.scheduled.list" && match.person === people[as],
  );
  const expectedRules = proof?.ruleHit
    ? [proof.ruleHit]
    : scopedList && rest.rules
      ? rest.rules
          .filter(
            ({ match, id }) => match.method !== scopedList.match.method || id === scopedList.id,
          )
          .map(({ id }) => id)
      : undefined;
  return {
    id: `scheduled.${id}`,
    as,
    ...rest,
    ...(rest.open.web === undefined
      ? steps
        ? { steps }
        : {}
      : {
          webProof: {
            ...rest.webProof,
            ...(steps ? { steps } : {}),
            ...(after.length ? { after } : {}),
            ...(cues.length ? { witness: cues } : {}),
            ...(expectedRules ? { expectedRules } : {}),
          },
        }),
  };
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
export const listPhone = "kin/{environmentId}/{orgId}/scheduled";
export const itemId = "sim-scheduled-press";
export const itemWeb = `scheduled?item=${itemId}`;
export const itemPhone = `Home → Tasks → More actions → Scheduled → Review the proof sheets`;
