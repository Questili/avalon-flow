import type { KinOrgId } from "@t3tools/contracts";

/**
 * Where a scope's rows came from. `cached` is what this device kept from before, shown on a cold
 * start until the host answers; only a live snapshot makes a scope `live`. `resync_needed` means a
 * delta skipped ahead of what is held, so the caller asks for one snapshot instead of guessing.
 */
export type SyncState = "cached" | "live" | "resync_needed";

/** One signed-in company session on this device. Nothing is shared across two of them. */
export interface SyncNamespace {
  readonly orgId: KinOrgId;
  readonly sessionId: string;
}

/** `kind -> id -> record`. */
export type SyncEntities<R> = Readonly<Record<string, Readonly<Record<string, R>>>>;

export interface SyncScope<R> {
  readonly scopeId: string;
  /** The host's change number this scope's rows are complete up to. Never moves back. */
  readonly cursor: number;
  readonly syncState: SyncState;
  readonly entities: SyncEntities<R>;
}

export interface SyncScopeSnapshot<R> {
  readonly scopeId: string;
  readonly cursor: number;
  readonly entities: SyncEntities<R>;
}

export interface SyncEntityRef {
  readonly kind: string;
  readonly id: string;
}

export interface SyncDelta<R> {
  readonly scopeId: string;
  readonly fromCursor: number;
  readonly toCursor: number;
  readonly upserts: ReadonlyArray<SyncEntityRef & { readonly record: R }>;
  readonly deletes: ReadonlyArray<SyncEntityRef>;
}

/**
 * What a delta did: `stale` was already held; `gap` means the scope now waits for a snapshot,
 * including a scope never snapshotted, since a delta alone can't say what else it holds.
 */
export type SyncDeltaOutcome = "applied" | "stale" | "gap";

/** Every namespace's scopes. Unchanged namespaces, scopes and kinds keep their identity. */
export interface ScopedSyncState<R> {
  readonly namespaces: Readonly<Record<string, Readonly<Record<string, SyncScope<R>>>>>;
}

const syncNamespaceKey = (namespace: SyncNamespace) =>
  `${namespace.orgId}\u0000${namespace.sessionId}`;

const NO_SCOPES: Readonly<Record<string, never>> = {};
const NO_ENTITIES: SyncEntities<never> = {};

export function selectByScope<R>(
  state: ScopedSyncState<R>,
  namespace: SyncNamespace,
  scopeId: string,
): SyncScope<R> | undefined {
  return state.namespaces[syncNamespaceKey(namespace)]?.[scopeId];
}

/**
 * A memoized selector for one kind's records over several scopes, in scope order; a later scope's
 * record wins an id both hold. It returns the previous array while none of those scopes' maps of
 * that kind changed, so a change elsewhere never re-renders its readers.
 */
export function createAcrossScopesSelector<R>() {
  let lastInputs: ReadonlyArray<Readonly<Record<string, R>> | undefined> = [];
  let lastResult: ReadonlyArray<R> = [];
  return (
    state: ScopedSyncState<R>,
    namespace: SyncNamespace,
    scopeIds: ReadonlyArray<string>,
    kind: string,
  ): ReadonlyArray<R> => {
    const scopes = state.namespaces[syncNamespaceKey(namespace)] ?? NO_SCOPES;
    const inputs = scopeIds.map((scopeId) => scopes[scopeId]?.entities[kind]);
    if (inputs.length === lastInputs.length && inputs.every((map, i) => map === lastInputs[i])) {
      return lastResult;
    }
    const merged = new Map<string, R>();
    for (const map of inputs) {
      if (map === undefined) continue;
      for (const [id, record] of Object.entries(map)) merged.set(id, record);
    }
    lastInputs = inputs;
    lastResult = [...merged.values()];
    return lastResult;
  };
}

/** One kind's records over several scopes, unmemoized; see `createAcrossScopesSelector`. */
export const selectAcrossScopes = <R>(
  state: ScopedSyncState<R>,
  namespace: SyncNamespace,
  scopeIds: ReadonlyArray<string>,
  kind: string,
): ReadonlyArray<R> => createAcrossScopesSelector<R>()(state, namespace, scopeIds, kind);

/** Keeps `previous`'s map for each kind whose records are all the same objects. */
function shareEntities<R>(previous: SyncEntities<R>, next: SyncEntities<R>): SyncEntities<R> {
  let same = Object.keys(previous).length === Object.keys(next).length;
  const shared: Record<string, Readonly<Record<string, R>>> = {};
  for (const [kind, records] of Object.entries(next)) {
    const before = previous[kind];
    const ids = Object.keys(records);
    const kept =
      before !== undefined &&
      ids.length === Object.keys(before).length &&
      ids.every((id) => Object.hasOwn(before, id) && before[id] === records[id]);
    shared[kind] = kept ? before : records;
    if (!kept) same = false;
  }
  return same ? previous : shared;
}

function applyChanges<R>(entities: SyncEntities<R>, delta: SyncDelta<R>): SyncEntities<R> {
  const touched = new Map<string, Record<string, R>>();
  const draft = (kind: string) => {
    let map = touched.get(kind);
    if (map === undefined) {
      map = { ...entities[kind] };
      touched.set(kind, map);
    }
    return map;
  };
  for (const { kind, id, record } of delta.upserts) {
    const view = touched.get(kind) ?? entities[kind] ?? {};
    if (!Object.hasOwn(view, id) || view[id] !== record) draft(kind)[id] = record;
  }
  for (const { kind, id } of delta.deletes) {
    if (Object.hasOwn(touched.get(kind) ?? entities[kind] ?? {}, id)) delete draft(kind)[id];
  }
  if (touched.size === 0) return entities;
  const next: Record<string, Readonly<Record<string, R>>> = { ...entities };
  for (const [kind, map] of touched) {
    if (Object.keys(map).length === 0) delete next[kind];
    else next[kind] = map;
  }
  return next;
}

export interface ScopedSyncStore<R> {
  readonly getState: () => ScopedSyncState<R>;
  /** Called once per change that moved anything; never for a no-op. */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Shows what this device kept, in one step, as `cached`. A scope the host already answered for
   * is left alone, so a late disk read never hides newer rows or claims to be live.
   */
  readonly hydrateFromSnapshot: (
    namespace: SyncNamespace,
    snapshot: { readonly scopes: ReadonlyArray<SyncScopeSnapshot<R>> },
  ) => void;
  readonly applyDelta: (namespace: SyncNamespace, delta: SyncDelta<R>) => SyncDeltaOutcome;
  /** The host's whole answer for a scope: replaces it in one step and makes it `live`. */
  readonly applyLiveSnapshot: (namespace: SyncNamespace, snapshot: SyncScopeSnapshot<R>) => void;
  /** Forgets everything held for a session; see `SessionEvictor`. */
  readonly evict: (namespace: SyncNamespace) => void;
}

export function createScopedSyncStore<R>(): ScopedSyncStore<R> {
  let state: ScopedSyncState<R> = { namespaces: {} };
  const listeners = new Set<() => void>();

  const commit = (
    namespace: SyncNamespace,
    scopes: Readonly<Record<string, SyncScope<R>>> | undefined,
  ) => {
    const key = syncNamespaceKey(namespace);
    if (state.namespaces[key] === scopes) return;
    const namespaces = { ...state.namespaces };
    if (scopes === undefined) delete namespaces[key];
    else namespaces[key] = scopes;
    state = { namespaces };
    for (const listener of listeners) listener();
  };
  const scopesOf = (namespace: SyncNamespace) =>
    state.namespaces[syncNamespaceKey(namespace)] ?? NO_SCOPES;

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrateFromSnapshot: (namespace, snapshot) => {
      const held = scopesOf(namespace);
      let next: Record<string, SyncScope<R>> | undefined;
      for (const scope of snapshot.scopes) {
        const current = next?.[scope.scopeId] ?? held[scope.scopeId];
        if (current !== undefined && current.syncState !== "cached") continue;
        if (current !== undefined && current.cursor > scope.cursor) continue;
        next ??= { ...held };
        next[scope.scopeId] = {
          scopeId: scope.scopeId,
          cursor: scope.cursor,
          syncState: "cached",
          entities: shareEntities(current?.entities ?? NO_ENTITIES, scope.entities),
        };
      }
      if (next !== undefined) commit(namespace, next);
    },
    applyDelta: (namespace, delta) => {
      const held = scopesOf(namespace);
      const current = held[delta.scopeId];
      if (current?.syncState === "resync_needed") return "gap";
      const cursor = current?.cursor ?? 0;
      if (delta.toCursor <= cursor) return "stale";
      if (current === undefined || delta.fromCursor > cursor) {
        commit(namespace, {
          ...held,
          [delta.scopeId]: {
            scopeId: delta.scopeId,
            cursor,
            syncState: "resync_needed",
            entities: current?.entities ?? NO_ENTITIES,
          },
        });
        return "gap";
      }
      commit(namespace, {
        ...held,
        [delta.scopeId]: {
          ...current,
          cursor: delta.toCursor,
          entities: applyChanges(current.entities, delta),
        },
      });
      return "applied";
    },
    applyLiveSnapshot: (namespace, snapshot) => {
      const held = scopesOf(namespace);
      const current = held[snapshot.scopeId];
      // A live snapshot behind live rows is an answer overtaken by deltas already applied.
      if (current?.syncState === "live" && current.cursor > snapshot.cursor) return;
      const entities = shareEntities(current?.entities ?? NO_ENTITIES, snapshot.entities);
      if (
        current?.syncState === "live" &&
        current.cursor === snapshot.cursor &&
        current.entities === entities
      ) {
        return;
      }
      commit(namespace, {
        ...held,
        [snapshot.scopeId]: {
          scopeId: snapshot.scopeId,
          cursor: snapshot.cursor,
          syncState: "live",
          entities,
        },
      });
    },
    evict: (namespace) => commit(namespace, undefined),
  };
}
