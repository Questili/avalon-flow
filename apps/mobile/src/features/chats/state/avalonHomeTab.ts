import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonOrgId, AvalonPersonId, EnvironmentId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { AvalonPhoneDockTab } from "../avalonPhoneDock";

export interface AvalonHomeTabScope {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}

export interface AvalonHomeTabState {
  readonly byScope: Readonly<Record<string, AvalonPhoneDockTab | null>>;
  /** A one-shot tab request made before Home resolved its active scope (e.g. join/deep-link). */
  readonly pending: {
    readonly environmentId: EnvironmentId | null;
    readonly tab: AvalonPhoneDockTab;
  } | null;
}

export const INITIAL_AVALON_HOME_TAB_STATE: AvalonHomeTabState = {
  byScope: {},
  pending: null,
};

/** The Avalon home's open tab per (environmentId, orgId, viewer); null is the first on the bar. */
export const avalonHomeTabAtom = Atom.make<AvalonHomeTabState>(INITIAL_AVALON_HOME_TAB_STATE).pipe(
  Atom.keepAlive,
);

export function avalonHomeTabScopeKey(scope: AvalonHomeTabScope): string {
  return `${scope.environmentId}\u0000${scope.orgId}\u0000${scope.personId}`;
}

export function avalonHomeScope(host: AvalonHost): AvalonHomeTabScope | null {
  if (host._tag !== "host" || host.probe._tag !== "ready") return null;
  const me = host.probe.orgs.me[0];
  return me === undefined
    ? null
    : { environmentId: host.environmentId, orgId: me.orgId, personId: me.personId };
}

export function avalonTargetScope(host: AvalonHost, orgId: AvalonOrgId): AvalonHomeTabScope | null {
  if (host._tag !== "host" || host.probe._tag !== "ready") return null;
  const me = host.probe.orgs.me.find((entry) => entry.orgId === orgId);
  return me === undefined
    ? null
    : { environmentId: host.environmentId, orgId: me.orgId, personId: me.personId };
}

export function isAvalonHomeTarget(
  homeScope: Pick<AvalonHomeTabScope, "environmentId" | "orgId"> | null,
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
): boolean {
  return (
    homeScope !== null &&
    homeScope.environmentId === target.environmentId &&
    homeScope.orgId === target.orgId
  );
}

export function selectAvalonHomeTab(
  state: AvalonHomeTabState,
  scope: AvalonHomeTabScope | null,
): AvalonPhoneDockTab | null {
  if (scope === null) return state.pending?.tab ?? null;
  if (
    state.pending !== null &&
    (state.pending.environmentId === null || state.pending.environmentId === scope.environmentId)
  ) {
    return state.pending.tab;
  }
  return state.byScope[avalonHomeTabScopeKey(scope)] ?? null;
}

export function withAvalonHomeTab(
  state: AvalonHomeTabState,
  scope: AvalonHomeTabScope,
  tab: AvalonPhoneDockTab | null,
): AvalonHomeTabState {
  const key = avalonHomeTabScopeKey(scope);
  const clearPending =
    state.pending !== null &&
    (state.pending.environmentId === null || state.pending.environmentId === scope.environmentId);
  if (state.byScope[key] === tab && !clearPending) return state;
  return {
    byScope: { ...state.byScope, [key]: tab },
    pending: clearPending ? null : state.pending,
  };
}

export function setAvalonHomeTab(
  registry: AtomRegistry.AtomRegistry,
  scope: AvalonHomeTabScope,
  tab: AvalonPhoneDockTab | null,
): void {
  const current = registry.get(avalonHomeTabAtom);
  const next = withAvalonHomeTab(current, scope, tab);
  if (next !== current) registry.set(avalonHomeTabAtom, next);
}

export function requestAvalonHomeTab(
  registry: AtomRegistry.AtomRegistry,
  tab: AvalonPhoneDockTab,
  environmentId: EnvironmentId | null = null,
): void {
  const current = registry.get(avalonHomeTabAtom);
  registry.set(avalonHomeTabAtom, {
    ...current,
    pending: { environmentId, tab },
  });
}
