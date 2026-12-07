import { AuthKinChatScope, authScopeRequiredResponse } from "@t3tools/contracts";
import { deviceScopeError } from "../../faults/authorization.ts";
import type { SimRule, SimScenario, WebProof } from "../../types.ts";

export const hostRoute = "/kin?settings=host";
export const memoryRoute = "/kin?settings=memory";
export const phoneHost = "kin/{environmentId}/{orgId}/host";
export const phoneMemory = "kin/{environmentId}/{orgId}/memory";
export const phoneDeveloper = "kin/{environmentId}/{orgId}/developer";
export const at = "2026-12-06T09:00:00.000Z";

type Steps = NonNullable<SimScenario["steps"]>;
export const tap = (target: string) => ({ do: "tap", target }) as const;
export const wait = (target: string) => ({ do: "wait", target }) as const;
export const scroll = (target: string) => ({ do: "scroll", target }) as const;
export const type = (target: string, value: string) => ({ do: "type", target, value }) as const;

export const role = (kind: string, name: string) => `role:${kind}:${name}`;
export const button = (name: string) => role("button", name);
export const developerShortcut: NonNullable<WebProof["preparePage"]> = async (page) => {
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  await page.keyboard.press(`${mac ? "Meta" : "Control"}+Alt+Shift+KeyD`);
};
export const css = (selector: string) => `css=${selector}`;

export function replace(method: string, value: unknown, payloadContains?: unknown): SimRule {
  return {
    id: `${method}.fixture${payloadContains === undefined ? "" : "." + JSON.stringify(payloadContains)}`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action: { kind: "replace", value },
  };
}

export function hang(method: string, payloadContains?: unknown): SimRule {
  return {
    id: `${method}.pending`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action: { kind: "hang" },
  };
}

export function defect(method: string, message = "The simulated read failed."): SimRule {
  return { id: `${method}.defect`, match: { method }, action: { kind: "defect", message } };
}

export const awaitRule =
  (rule: SimRule): NonNullable<WebProof["afterSteps"]> =>
  async (sim) => {
    const signal = AbortSignal.timeout(8000);
    const events = await sim.events?.(signal);
    try {
      if (((await sim.state()).ruleHits?.[rule.id] ?? 0) > 0) return;
      if (events)
        for await (const event of events) {
          if (event.kind === "rule" && event.rule === rule.id) return;
        }
      throw new Error(`Rule did not hit: ${rule.id}`);
    } finally {
      await events?.return(undefined);
    }
  };

export const older = (method: string) => defect(method, `Unknown request tag: ${method}`);

export function fail(
  method: string,
  reason:
    | "unavailable"
    | "not_allowed"
    | "not_found"
    | "conflict"
    | "invalid_state"
    | "device"
    | "owner-level",
  message: string,
  payloadContains?: unknown,
): SimRule {
  return {
    id: `${method}.${reason}`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action: {
      kind: "fail",
      error:
        reason === "device"
          ? deviceScopeError(method)
          : reason === "owner-level"
            ? {
                _tag: "EnvironmentAuthorizationError",
                ...authScopeRequiredResponse(AuthKinChatScope),
                message,
              }
            : { _tag: "KinChatError", reason, message },
    },
  };
}

export function scenario(
  name: string,
  title: string,
  covers: SimScenario["covers"],
  open: SimScenario["open"],
  options: {
    readonly rules?: ReadonlyArray<SimRule>;
    readonly steps?: Steps;
    readonly expect?: string;
    readonly setup?: NonNullable<SimScenario["setup"]>;
    readonly motion?: boolean;
    readonly webProof?: WebProof;
  } = {},
): SimScenario {
  const { expect, steps, webProof, ...rest } = options;
  return {
    id: `dev-host.${name}`,
    title,
    covers,
    as: "owner",
    open,
    ...rest,
    ...(open.web === undefined
      ? steps
        ? { steps }
        : {}
      : { webProof: { ...webProof, ...(steps ? { steps } : {}) } }),
    settle: expect === undefined ? "idle" : { text: expect },
  };
}

export function as(scenario: SimScenario, person: SimScenario["as"]): SimScenario {
  return person === "owner"
    ? scenario
    : { ...scenario, id: `${scenario.id}.${person}`, as: person };
}
