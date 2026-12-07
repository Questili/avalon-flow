import { AuthKinChatScope, type KinChatError } from "@t3tools/contracts";
import type { SimRule, SimScenario, WebAction, WebAnchor } from "../../types.ts";

export const dealsRoute = "clients?tab=deals";
export const dealKey = "DL-501";
export const dealRoute = `${dealsRoute}&task=${dealKey}`;
export const clientRoute = "clients?client=C-1";
export const stagesRoute = "settings/deals";
export const phoneDeals = "Home → Clients → Deals";
export const phoneDeal = `kin/{environmentId}/{orgId}/deals/${dealKey}`;
export const phoneClient = "kin/{environmentId}/{orgId}/clients/C-1";
export const phoneStages = "kin/{environmentId}/{orgId}/settings/deals";
export const concern = "Paper samples";
export const phoneConcern = `${phoneDeals} → What we hear → ${concern}`;

export function shape(
  method: string,
  action: SimRule["action"],
  payloadContains?: SimRule["match"]["payloadContains"],
): SimRule {
  return {
    id: `${method}.${action.kind}`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action,
  };
}

export const hold = (method: string, match?: unknown) => shape(method, { kind: "hang" }, match);

export const reply = (method: string, value: unknown, match?: unknown) =>
  shape(method, { kind: "replace", value }, match);

export const fail = (
  method: string,
  reason: KinChatError["reason"],
  message: string,
  match?: unknown,
) => shape(method, { kind: "fail", error: { _tag: "KinChatError", reason, message } }, match);

export const deviceRefusal = (method: string, match?: unknown) =>
  shape(
    method,
    {
      kind: "fail",
      error: {
        _tag: "EnvironmentAuthorizationError",
        requiredScope: AuthKinChatScope,
        message: "This device cannot read this record.",
      },
    },
    match,
  );

export const noAnswer = (method: string, match?: unknown) =>
  shape(method, { kind: "defect", message: "Simulated request interruption" }, match);

type Step = NonNullable<SimScenario["steps"]>[number];
export const tap = (target: string): Step => ({ do: "tap", target });
export const fill = (target: string, value: string): Step => ({ do: "type", target, value });
export const see = (target: string): Step => ({ do: "wait", target });
export const scrollTo = (target: string): Step => ({ do: "scroll", target });

type ScenarioDetails = Omit<SimScenario, "id" | "as" | "settle" | "steps"> & {
  readonly as?: SimScenario["as"];
  readonly steps?: ReadonlyArray<WebAction>;
  readonly settle: string | SimScenario["settle"] | ReadonlyArray<WebAnchor>;
};

export function scene(
  id: string,
  { as = "owner", settle, steps, webProof, ...details }: ScenarioDetails,
): SimScenario {
  const nativeSteps = steps?.flatMap((step) =>
    step.do === "tap" || step.do === "type" || step.do === "wait" || step.do === "scroll"
      ? [step]
      : [],
  );
  if (Array.isArray(settle)) {
    return {
      ...details,
      id: `clients.${id}`,
      as,
      webProof: { ...(steps ? { steps } : {}), ...webProof, witness: settle },
      settle: "idle",
    };
  }
  const condition = settle as string | SimScenario["settle"];
  return {
    ...details,
    ...(details.open.web === undefined
      ? nativeSteps
        ? { steps: nativeSteps }
        : {}
      : { webProof: { ...(steps ? { steps } : {}), ...webProof } }),
    id: `clients.${id}`,
    as,
    settle: typeof condition === "string" && condition !== "idle" ? { text: condition } : condition,
  };
}

export const disabled = (target: string): WebAnchor => ({ target, disabled: true, scroll: true });
export const checkDisabled = (target: string): WebAction => ({
  do: "check",
  anchor: disabled(target),
});

export const ids = (prefix: string, ...states: string[]) =>
  states.map((state) => `${prefix}.${state}`);

export const contrastDealTitle = "Proof-sample reorder";
export async function seedContrastDeal(sim: import("../../types.ts").SimHandle) {
  return (await sim.rpc("owner", "kin.work.createDeal", {
    party: "C-1",
    title: contrastDealTitle,
    clientRequestId: "sim-proof-sample-reorder",
  })) as { deal: { key: string } };
}
