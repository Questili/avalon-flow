import { deviceScopeError } from "../../faults/authorization.ts";
import { serverFailure } from "../../faults/scenario-rules.ts";
import { faultMatrix } from "../../faults/index.ts";
import type { SimRule, SimScenario, WebAnchor, WebAction } from "../../types.ts";

export const phoneOrg = "/kin/:environmentId/:orgId";
export const phoneWork = `${phoneOrg}/work`;

export type Marker =
  | {
      readonly text: string;
      readonly retry?: boolean;
      readonly inDialog?: true;
      readonly startsWith?: true;
    }
  | { readonly status: string }
  | { readonly selector: string }
  | {
      readonly button: string;
      readonly inDialog?: true;
      readonly hidden?: boolean;
      readonly showing?: string;
      readonly disabled?: boolean;
    };

export type Fixture = SimScenario & {
  readonly marker?: Marker;
  readonly beforeApply?: {
    readonly marker: Marker;
    readonly retain?: true;
    readonly rules?: ReadonlyArray<SimRule>;
  };
  readonly narrowSteps?: SimScenario["steps"];
  readonly proofRules?: ReadonlyArray<string>;
};

const matrix = faultMatrix();

export type Failure = "offline" | "refused-device" | "busy";

export function rule(
  method: string,
  action: SimRule["action"],
  payloadContains?: unknown,
): SimRule {
  return {
    id: `work.${method}.${action.kind}`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action,
  };
}

function matrixAction(method: string, suffix: string) {
  const hit = matrix[method]?.find(({ id }) => id === `fault.${method}.${suffix}`);
  if (hit === undefined || hit.action.kind === "drop")
    throw new Error(`No compatible matrix rule for ${method}.${suffix}`);
  return hit.action;
}

export function failureAction(method: string, state: Failure): SimRule["action"] {
  switch (state) {
    case "offline":
      return matrixAction(method, "defect");
    case "refused-device":
      return { kind: "fail", error: deviceScopeError(method) };
    case "busy":
      return { kind: "fail", error: serverFailure(method, "unavailable") };
  }
}

const failureMarker = (state: Failure, what: string): Marker => {
  switch (state) {
    case "offline":
      return { text: `${what}. Check your connection to the server and try again.`, retry: true };
    case "refused-device":
      return { text: "This device isn't allowed to do that.", retry: false };
    case "busy":
      return {
        text: `${what}. Avalon Flow isn't answering right now. Try again in a moment.`,
        retry: true,
      };
  }
};

export function fixture(
  value: Omit<Fixture, "settle"> & { readonly settle?: Fixture["settle"] },
): Fixture {
  const anchor = (marker: Marker): WebAnchor =>
    "selector" in marker
      ? { target: `css=${marker.selector}` }
      : "status" in marker
        ? { target: `role:status:${marker.status}` }
        : {
            target:
              "text" in marker
                ? `${marker.startsWith ? "prefix" : "text"}:${marker.text}`
                : `role:button:${marker.button}`,
            ...(marker.inDialog ? { within: "role:dialog" } : {}),
            ...("hidden" in marker && marker.hidden ? { hidden: true } : {}),
            ...("disabled" in marker && marker.disabled !== undefined
              ? { disabled: marker.disabled }
              : {}),
          };
  const marker = value.marker;
  const before = value.beforeApply;
  const lastAnchor = value.steps?.findLast(
    ({ do: action, target }) => (action === "scroll" || action === "wait") && target !== undefined,
  )?.target;
  const target = marker && "showing" in marker ? (marker.showing ?? lastAnchor) : lastAnchor;
  const witness =
    marker === undefined
      ? []
      : [
          ...(before?.retain ? [anchor(before.marker)] : []),
          ...("hidden" in marker && marker.hidden ? [{ target: target ?? "role:main" }] : []),
          anchor(marker),
          ...("retry" in marker && marker.retry !== undefined
            ? [{ target: "role:button:Try again", hidden: !marker.retry }]
            : []),
        ];
  const narrowSteps = value.narrowSteps;
  const asNarrow = (value.steps ?? []) as ReadonlyArray<WebAction>;
  return {
    ...value,
    ...(value.open.web && marker
      ? {
          webProof: {
            witness,
            ...(before
              ? {
                  setupAfter: {
                    anchor: anchor(before.marker),
                    ...(before.rules ? { rules: before.rules } : {}),
                  },
                }
              : {}),
            ...(narrowSteps
              ? {
                  narrowSteps: [
                    { do: "resize", width: 1440, height: 900 },
                    ...asNarrow,
                    { do: "resize", width: 390, height: 844 },
                    ...narrowSteps,
                  ],
                }
              : {}),
            ...(value.proofRules ? { expectedRules: value.proofRules } : {}),
          },
        }
      : {}),
    settle:
      value.settle ??
      (value.marker && "text" in value.marker ? { text: value.marker.text } : "idle"),
  };
}

export interface ReadSurface {
  readonly name: string;
  readonly title: string;
  readonly method: string;
  readonly open: Fixture["open"];
  readonly what: string;
  readonly failedId?: string;
  readonly match?: unknown;
}

export function readState(
  surface: ReadSurface,
  state: Failure | "loading",
  covers: ReadonlyArray<string> = [],
  marker?: Marker,
): Fixture {
  const { name, title, method, open, what, failedId, match } = surface;
  return fixture({
    id: `work.${name}.${state}`,
    title: `${title}: ${state === "offline" ? "read did not answer" : state.replaceAll("-", " ")}`,
    covers:
      failedId === undefined || state === "loading" ? covers : [`${failedId}.${state}`, ...covers],
    as: "owner",
    open,
    rules: [
      rule(method, state === "loading" ? { kind: "hang" } : failureAction(method, state), match),
    ],
    marker:
      marker ??
      (state === "loading"
        ? { status: `Loading ${title.toLowerCase()}` }
        : failureMarker(state, what)),
  });
}
