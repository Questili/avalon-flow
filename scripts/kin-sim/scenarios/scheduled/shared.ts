import type { KinChatError } from "@t3tools/contracts";
import type { SimRule, SimScenario, WebAnchor, WebProof } from "../../types.ts";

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

function webTarget(target: string) {
  if (target.startsWith("dialog-button:"))
    return `css=[role="alertdialog"] >> role=button[name=${JSON.stringify(target.slice(14))}s]`;
  if (/^(switch|menuitem|combobox):/.test(target)) return `role:${target}`;
  return target;
}

export const scheduledFixtureTime = "2026-12-06T11:00:00.000Z";

function captureProof({
  id,
  as,
  open,
  rules,
  settle,
  steps,
  proof,
}: ScheduledScenario): WebProof & { readonly screenAt?: number } {
  const method = open.web?.startsWith("scheduled?item=")
    ? "kin.scheduled.get"
    : open.web?.startsWith("scheduled")
      ? "kin.scheduled.list"
      : "kin.checkIns.list";
  const reads = rules?.filter((rule) => rule.match.method === method);
  const read =
    reads?.find((rule) => rule.match.person === people[as]) ??
    reads?.find((rule) => rule.match.person === undefined);
  const expected = proof?.ruleHit ?? read?.id;
  const disabled = (proof?.disabled ?? []).map((target): WebAnchor => ({
    target: webTarget(target),
    disabled: true,
  }));
  const retry =
    proof?.retry === undefined ? [] : [{ target: "role:button:Try again", hidden: !proof.retry }];
  const hidden = (proof?.hidden ?? []).map((target) => ({
    target: `text:${target}`,
    hidden: true,
  }));
  const selector = proof?.selector ? { target: `css=${proof.selector}` } : undefined;
  const settled =
    typeof settle === "object" && "text" in settle ? { target: `text:${settle.text}` } : undefined;
  const primary = proof?.scroll
    ? { target: webTarget(proof.scroll) }
    : (disabled.at(-1) ?? settled ?? selector);
  if (!primary) throw new Error("Scheduled web capture needs a painted witness");
  return {
    ...(id === "list-live-reminder" ? {} : { screenAt: Date.parse(scheduledFixtureTime) }),
    witness: [{ ...primary, scroll: true }, ...hidden, ...retry.filter((anchor) => anchor.hidden)],
    steps:
      steps?.map((step) => (step.target ? { ...step, target: webTarget(step.target) } : step)) ??
      [],
    after: [
      ...(settled && primary.target !== settled.target ? [settled] : []),
      ...(selector ? [selector] : []),
      ...(proof?.visible ?? []).map((target) => ({ target: `contains:${target}` })),
      ...disabled,
      ...retry.filter((anchor) => !anchor.hidden),
    ].map((anchor) => ({ do: "check" as const, anchor })),
    ...(expected ? { expectedRules: [expected] } : {}),
  };
}

export function scene({
  id,
  as = "owner",
  ...rest
}: Omit<ScheduledScenario, "as"> & { readonly as?: Role }): ScheduledScenario {
  return {
    id: `scheduled.${id}`,
    as,
    ...rest,
    ...(rest.open.web
      ? { webProof: { ...captureProof({ id, as, ...rest }), ...rest.webProof } }
      : {}),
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
export const listPhone = "kin/:environmentId/kin-default/scheduled";
export const itemId = "sim-scheduled-press";
export const itemWeb = `scheduled?item=${itemId}`;
export const itemPhone = `Home → Chats → Scheduled → Review the proof sheets`;
