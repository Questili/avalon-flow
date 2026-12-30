import {
  avalonHostSignedOut,
  type AvalonHost,
  type AvalonRouteHost,
} from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonInboxScreenState } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AvalonOrgId, type AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { AvalonWorkTarget } from "./state/useAvalonWork";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

export type AvalonWaitingParams = {
  readonly environmentId?: string;
  readonly orgId?: string;
};

export type AvalonWaitingRouteTarget =
  | { readonly kind: "default" }
  | { readonly kind: "invalid" }
  | { readonly kind: "target"; readonly target: AvalonWorkTarget };

export function parseAvalonWaitingParams(
  params: AvalonWaitingParams | undefined,
): AvalonWaitingRouteTarget {
  if (params === undefined || (params.environmentId === undefined && params.orgId === undefined)) {
    return { kind: "default" };
  }
  if (params.environmentId === undefined || params.orgId === undefined) {
    return { kind: "invalid" };
  }
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null
    ? { kind: "invalid" }
    : { kind: "target", target: { environmentId, orgId } };
}

/**
 * Freezes the first resolved company target for a parameterless `/kin/waiting` visit so a stand-in
 * host returning mid-visit cannot retarget the mounted screen to another host.
 */
export function freezeAvalonWaitingTarget(
  frozen: AvalonWorkTarget | null,
  defaultHost: AvalonHost,
): AvalonWorkTarget | null {
  if (frozen !== null) return frozen;
  if (defaultHost._tag !== "host" || defaultHost.probe._tag !== "ready") return null;
  const first = defaultHost.probe.orgs.me[0];
  return first === undefined
    ? null
    : { environmentId: defaultHost.environmentId, orgId: first.orgId };
}

/** Filters a host's inbox screen state to one explicit company, never leaking another org's rows. */
export function filterAvalonInboxState(
  state: AvalonInboxScreenState,
  host: AvalonRouteHost,
  orgId: AvalonOrgId | undefined,
): AvalonInboxScreenState {
  if (orgId === undefined) return state;
  if (
    host._tag === "host" &&
    host.probe._tag === "ready" &&
    !host.probe.orgs.me.some((entry) => entry.orgId === orgId)
  ) {
    return { _tag: "noIdentity" };
  }
  if (state._tag !== "ready") return state;
  return {
    ...state,
    inbox: {
      ...state.inbox,
      value: {
        chats: state.inbox.value.chats.filter((chat) => chat.orgId === orgId),
        waiting: state.inbox.value.waiting.filter((item) => item.orgId === orgId),
      },
    },
  };
}

/** Resolves Waiting's scoped target, viewer, and whether the news section is actually rendered. */
export function resolveAvalonWaitingTargetState(input: {
  readonly target: AvalonWorkTarget;
  readonly routeHost: AvalonRouteHost;
  readonly rawInboxState: AvalonInboxScreenState;
}): {
  readonly host: AvalonHost;
  readonly openTarget: AvalonWorkTarget | null;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly inboxState: AvalonInboxScreenState;
} {
  const host: AvalonHost = input.routeHost._tag === "unpaired" ? { _tag: "none" } : input.routeHost;
  const probe = host._tag === "host" ? host.probe : null;
  const identity =
    probe?._tag === "ready"
      ? probe.orgs.me.find((entry) => entry.orgId === input.target.orgId)
      : undefined;
  const viewerPersonId = identity?.personId ?? null;
  const inboxState = filterAvalonInboxState(
    input.rawInboxState,
    input.routeHost,
    input.target.orgId,
  );
  const openTarget =
    input.routeHost._tag === "host" && (probe?._tag !== "ready" || identity !== undefined)
      ? input.target
      : null;
  return { host, openTarget, viewerPersonId, inboxState };
}

/** True only when AvalonScreenState actually renders Waiting's ready content (including news). */
export function isAvalonWaitingNewsRendered(input: {
  readonly openTarget: AvalonWorkTarget | null;
  readonly host: AvalonHost;
  readonly routeHost: AvalonRouteHost;
  readonly state: AvalonInboxScreenState;
  readonly teammate: boolean;
  readonly signedOut: ReadonlyArray<EnvironmentId>;
}): boolean {
  if (input.openTarget === null || input.routeHost._tag === "unpaired") return false;
  if (!input.teammate && avalonHostSignedOut(input.host, input.signedOut)) return false;
  return input.state._tag === "ready";
}
