import type { SimRule, SimScenario, Step, WebAction } from "../../types.ts";

export const hostRoute = "/kin?settings=host";
export const memoryRoute = "/kin?settings=memory";
export const phoneHost = "kin/:environmentId/:orgId/host";
export const phoneMemory = "kin/:environmentId/:orgId/memory";
export const phoneDeveloper = "kin/:environmentId/:orgId/developer";
export const at = "2026-12-06T09:00:00.000Z";

type Steps = NonNullable<SimScenario["steps"]>;
export const tap = (target: string) => ({ do: "tap", target }) as const;
export const wait = (target: string) => ({ do: "wait", target }) as const;
export const scroll = (target: string) => ({ do: "scroll", target }) as const;
export const type = (target: string, value: string) => ({ do: "type", target, value }) as const;

export const role = (kind: string, name: string) => `role=${kind}:${name}`;
export const button = (name: string) => role("button", name);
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

export const older = (method: string) => defect(method, `Unknown request tag: ${method}`);

export function fail(
  method: string,
  reason: "unavailable" | "not_allowed" | "not_found" | "conflict" | "invalid_state" | "device",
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
          ? { _tag: "EnvironmentAuthorizationError", requiredScope: "kin:chat", message }
          : { _tag: "KinChatError", reason, message },
    },
  };
}

const sectionPicker = "narrow section picker";

function webTarget(target: string) {
  if (target === sectionPicker) return "role:combobox:Section";
  if (target.startsWith("key=")) return `browser:key:${target.slice(4)}`;
  if (target.startsWith("role=")) return `role:${target.slice(5)}`;
  return target.startsWith("css=") ? target : `text:${target}`;
}

function captureStep(step: Step): WebAction {
  if (!step.target) return step;
  if (step.target === "sim=offline")
    return { ...step, target: "sim:offline", ms: step.ms ?? 60_000 };
  return { ...step, target: webTarget(step.target) };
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
    readonly expectedRules?: ReadonlyArray<string>;
  } = {},
): SimScenario {
  const { expect, expectedRules, ...rest } = options;
  const authoredSteps = rest.steps ?? [];
  const steps = authoredSteps.filter((step) => step.target !== sectionPicker).map(captureStep);
  const pickerOpen = authoredSteps.at(-1)?.target === sectionPicker;
  const narrow = pickerOpen
    ? authoredSteps.map(captureStep)
    : [
        { do: "resize", width: 1440, height: 900 } as const,
        ...steps,
        { do: "resize", width: 390, height: 844 } as const,
      ];
  return {
    id: `dev-host.${name}`,
    title,
    covers,
    as: "owner",
    open,
    ...rest,
    settle: expect === undefined ? "idle" : { text: expect },
    ...(open.web && expect
      ? {
          webProof: {
            steps,
            ...(steps.length > 0 ? { narrowSteps: narrow } : {}),
            witness: [{ target: webTarget(expect), scroll: true }],
            ...(pickerOpen
              ? {
                  narrowWitness: [{ target: "role:option:Allowances", scroll: true }],
                }
              : {}),
            ...(expectedRules ? { expectedRules } : {}),
          },
        }
      : {}),
  };
}

export function as(scenario: SimScenario, person: SimScenario["as"]): SimScenario {
  if (person === "owner") return scenario;
  const { webProof } = scenario;
  const expectedRules = webProof?.expectedRules?.map((id) =>
    id === "kin.chat.subscribe.owner" ? `kin.chat.subscribe.${person}` : id,
  );
  return {
    ...scenario,
    id: `${scenario.id}.${person}`,
    as: person,
    ...(expectedRules ? { webProof: { ...webProof, expectedRules } } : {}),
  };
}
