import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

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
  hostEnvironmentId: EnvironmentId | null = null,
): AvalonPhoneDockTab | null {
  const activeEnvironmentId = scope?.environmentId ?? hostEnvironmentId;
  if (
    state.pending !== null &&
    (state.pending.environmentId === null ||
      (activeEnvironmentId !== null && state.pending.environmentId === activeEnvironmentId))
  ) {
    return state.pending.tab;
  }
  if (scope === null) return null;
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

/**
 * Records a dock tap or Android hardware Back step: writes the resolved company/viewer slot when
 * known, or holds a host-bound pending choice while the host probe is still unresolved so taps and
 * Back work immediately without leaking across hosts.
 */
export function chooseAvalonHomeTab(
  registry: AtomRegistry.AtomRegistry,
  input: {
    readonly homeScope: AvalonHomeTabScope | null;
    readonly hostEnvironmentId: EnvironmentId | null;
    readonly tab: AvalonPhoneDockTab;
  },
): void {
  if (input.homeScope !== null) {
    setAvalonHomeTab(registry, input.homeScope, input.tab);
    return;
  }
  requestAvalonHomeTab(registry, input.tab, input.hostEnvironmentId);
}

/**
 * Reconciles a pending tab request or off-dock selection once the company's dock is known.
 * Only an explicit pending request for off-dock Chats or Files navigates to its standalone screen;
 * unpinning the active tab or cold-opening a stale saved tab just clears the selection.
 */
export function avalonHomeTabEffect(input: {
  readonly known: boolean;
  readonly leave: boolean;
  readonly pendingMatch: boolean;
  readonly pendingTab: AvalonPhoneDockTab | null;
  readonly heldNow: AvalonPhoneDockTab | null;
}):
  | { readonly kind: "none" }
  | { readonly kind: "promote"; readonly tab: AvalonPhoneDockTab }
  | { readonly kind: "clear"; readonly open: "AvalonCompanyChats" | "AvalonFiles" | null } {
  if (!input.known) return { kind: "none" };
  if (input.leave) {
    const open = !input.pendingMatch
      ? null
      : input.heldNow === "chats"
        ? "AvalonCompanyChats"
        : input.heldNow === "files"
          ? "AvalonFiles"
          : null;
    return { kind: "clear", open };
  }
  if (input.pendingMatch && input.pendingTab !== null) {
    return { kind: "promote", tab: input.pendingTab };
  }
  return { kind: "none" };
}

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** Identifies the host paired by recovery: newly added catalog entry first, else matching origin. */
export function findAvalonRecoveredEnvironmentId(input: {
  readonly beforeIds: ReadonlySet<EnvironmentId>;
  readonly entries: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly httpBaseUrls: ReadonlyArray<string>;
  }>;
  readonly origin: string;
}): EnvironmentId | null {
  const added = input.entries.filter((entry) => !input.beforeIds.has(entry.environmentId));
  if (added.length === 1) return added[0]!.environmentId;
  const normalizedOrigin = normalizeOrigin(input.origin);
  if (normalizedOrigin === null) return null;
  const candidates = added.length > 0 ? added : input.entries;
  for (const entry of candidates) {
    if (entry.httpBaseUrls.some((url) => normalizeOrigin(url) === normalizedOrigin)) {
      return entry.environmentId;
    }
  }
  return null;
}
