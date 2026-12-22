/**
 * Where a scope's rows came from. `cached` is what this device kept from before, shown on a cold
 * start until the host answers; only a live snapshot makes a scope `live`. `resync_needed` means a
 * delta skipped ahead of what is held, so the caller asks for one snapshot instead of guessing.
 */
export type SyncState = "cached" | "live" | "resync_needed";

/**
 * One signed-in company session on this device. Nothing is shared across two of them. `orgId` is
 * the company, or, on a client that reaches one company per host, that host's environment.
 */
export interface SyncNamespace {
  readonly orgId: string;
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
 * including a scope never snapshotted, since a delta alone can't say what else it holds;
 * `invalid` carried a cursor that is not a whole number from 0 up, or ran backwards, and changed
 * nothing.
 */
export type SyncDeltaOutcome = "applied" | "stale" | "gap" | "invalid";

/** Every namespace's scopes. Unchanged namespaces, scopes and kinds keep their identity. */
export interface ScopedSyncState<R> {
  readonly namespaces: Readonly<Record<string, Readonly<Record<string, SyncScope<R>>>>>;
}

const syncNamespaceKey = (namespace: SyncNamespace) =>
  `${namespace.orgId}\u0000${namespace.sessionId}`;

const isValidCursor = (n: number) => Number.isSafeInteger(n) && n >= 0;

/**
 * Every map here is keyed by host or caller text, so none inherits from `Object.prototype`:
 * `__proto__`, `constructor` or `toString` are ordinary keys. Never copy one with `{ ...map }`.
 */
const cloneNull = <V>(source?: Readonly<Record<string, V>>): Record<string, V> =>
  Object.assign(Object.create(null) as Record<string, V>, source);

const own = <V>(map: Readonly<Record<string, V>> | undefined, key: string): V | undefined =>
  map !== undefined && Object.hasOwn(map, key) ? map[key] : undefined;

const NO_SCOPES: Readonly<Record<string, never>> = Object.freeze(cloneNull<never>());
const NO_ENTITIES: SyncEntities<never> =
  Object.freeze(cloneNull<Readonly<Record<string, never>>>());

/** Evicted sessions remembered, so a disk read still in flight can't bring their rows back. */
const EVICTED_NAMESPACE_MEMORY = 256;

export function selectByScope<R>(
  state: ScopedSyncState<R>,
  namespace: SyncNamespace,
  scopeId: string,
): SyncScope<R> | undefined {
  return own(own(state.namespaces, syncNamespaceKey(namespace)), scopeId);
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
    const scopes = own(state.namespaces, syncNamespaceKey(namespace)) ?? NO_SCOPES;
    const inputs = scopeIds.map((scopeId) => own(own(scopes, scopeId)?.entities, kind));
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
  const shared = cloneNull<Readonly<Record<string, R>>>();
  for (const [kind, records] of Object.entries(next)) {
    const before = own(previous, kind);
    const ids = Object.keys(records);
    const kept =
      before !== undefined &&
      ids.length === Object.keys(before).length &&
      ids.every((id) => Object.hasOwn(before, id) && before[id] === records[id]);
    shared[kind] = kept ? before : cloneNull(records);
    if (!kept) same = false;
  }
  return same ? previous : shared;
}

function applyChanges<R>(entities: SyncEntities<R>, delta: SyncDelta<R>): SyncEntities<R> {
  const touched = new Map<string, Record<string, R>>();
  const draft = (kind: string) => {
    let map = touched.get(kind);
    if (map === undefined) {
      map = cloneNull(own(entities, kind));
      touched.set(kind, map);
    }
    return map;
  };
  for (const { kind, id, record } of delta.upserts) {
    const view = touched.get(kind) ?? own(entities, kind) ?? NO_SCOPES;
    if (!Object.hasOwn(view, id) || view[id] !== record) draft(kind)[id] = record;
  }
  for (const { kind, id } of delta.deletes) {
    if (Object.hasOwn(touched.get(kind) ?? own(entities, kind) ?? NO_SCOPES, id)) {
      delete draft(kind)[id];
    }
  }
  if (touched.size === 0) return entities;
  const next = cloneNull(entities);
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
   * is left alone, so a late disk read never hides newer rows or claims to be live; so is a
   * session already evicted, so it never brings deleted rows back.
   */
  readonly hydrateFromSnapshot: (
    namespace: SyncNamespace,
    snapshot: { readonly scopes: ReadonlyArray<SyncScopeSnapshot<R>> },
  ) => void;
  readonly applyDelta: (namespace: SyncNamespace, delta: SyncDelta<R>) => SyncDeltaOutcome;
  /**
   * The host's whole answer for a scope: replaces it in one step and makes it `live`. While the
   * scope waits on a gap, only an answer at or past the gap's end clears it.
   */
  readonly applyLiveSnapshot: (namespace: SyncNamespace, snapshot: SyncScopeSnapshot<R>) => void;
  /** Forgets one scope, such as a chat the person lost access to. */
  readonly evictScope: (namespace: SyncNamespace, scopeId: string) => void;
  /**
   * The host let one scope in again, such as a chat reopened on a fresh subscribe: its traffic
   * counts again. An evicted session stays evicted.
   */
  readonly admitScope: (namespace: SyncNamespace, scopeId: string) => void;
  /**
   * Whether the session was evicted, or with `scopeId`, whether that scope's traffic is refused
   * (its session evicted, the scope evicted or outside `retainScopes`).
   */
  readonly isEvicted: (namespace: SyncNamespace, scopeId?: string) => boolean;
  /** Forgets every scope of the session outside `allowedScopeIds`. */
  readonly retainScopes: (
    namespace: SyncNamespace,
    allowedScopeIds: ReadonlySet<string> | ReadonlyArray<string>,
  ) => void;
  /** Forgets everything held for a session; see `SessionEvictor`. */
  readonly evict: (namespace: SyncNamespace) => void;
}

export function createScopedSyncStore<R>(): ScopedSyncStore<R> {
  let state: ScopedSyncState<R> = { namespaces: cloneNull() };
  const listeners = new Set<() => void>();
  const evicted = new Set<string>();
  const evictedScopes = new Set<string>();
  const retained = new Map<string, Set<string>>();
  const rememberBounded = (set: Set<string>, key: string) => {
    set.delete(key);
    set.add(key);
    if (set.size > EVICTED_NAMESPACE_MEMORY) {
      set.delete(set.values().next().value!);
    }
  };
  /** For a scope in `resync_needed`, the furthest cursor a skipped delta reached. */
  const gapEnds = new Map<string, number>();
  const gapKey = (namespace: SyncNamespace, scopeId: string) =>
    `${syncNamespaceKey(namespace)}\u0000${scopeId}`;
  const isScopeBlocked = (namespace: SyncNamespace, scopeId: string) => {
    const key = syncNamespaceKey(namespace);
    if (evicted.has(key)) return true;
    if (evictedScopes.has(gapKey(namespace, scopeId))) return true;
    const allowed = retained.get(key);
    return allowed !== undefined && !allowed.has(scopeId);
  };

  const commit = (
    namespace: SyncNamespace,
    scopes: Readonly<Record<string, SyncScope<R>>> | undefined,
  ) => {
    const key = syncNamespaceKey(namespace);
    if (own(state.namespaces, key) === scopes) return;
    const namespaces = cloneNull(state.namespaces);
    if (scopes === undefined || Object.keys(scopes).length === 0) delete namespaces[key];
    else namespaces[key] = scopes;
    state = { namespaces };
    for (const listener of listeners) listener();
  };
  const scopesOf = (namespace: SyncNamespace) =>
    own(state.namespaces, syncNamespaceKey(namespace)) ?? NO_SCOPES;
  const withScope = (namespace: SyncNamespace, scope: SyncScope<R>) => {
    const next = cloneNull(scopesOf(namespace));
    next[scope.scopeId] = scope;
    commit(namespace, next);
  };
  const dropScopes = (namespace: SyncNamespace, drop: (scopeId: string) => boolean) => {
    const held = scopesOf(namespace);
    const doomed = Object.keys(held).filter(drop);
    if (doomed.length === 0) return;
    const next = cloneNull(held);
    for (const scopeId of doomed) {
      delete next[scopeId];
      const scopeKey = gapKey(namespace, scopeId);
      gapEnds.delete(scopeKey);
      rememberBounded(evictedScopes, scopeKey);
    }
    commit(namespace, next);
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrateFromSnapshot: (namespace, snapshot) => {
      if (evicted.has(syncNamespaceKey(namespace))) return;
      const held = scopesOf(namespace);
      let next: Record<string, SyncScope<R>> | undefined;
      for (const scope of snapshot.scopes) {
        if (!isValidCursor(scope.cursor)) continue;
        if (isScopeBlocked(namespace, scope.scopeId)) continue;
        const current = own(next, scope.scopeId) ?? own(held, scope.scopeId);
        if (current !== undefined && current.syncState !== "cached") continue;
        if (current !== undefined && current.cursor > scope.cursor) continue;
        const entities = shareEntities(current?.entities ?? NO_ENTITIES, scope.entities);
        if (current?.cursor === scope.cursor && current.entities === entities) continue;
        next ??= cloneNull(held);
        next[scope.scopeId] = {
          scopeId: scope.scopeId,
          cursor: scope.cursor,
          syncState: "cached",
          entities,
        };
      }
      if (next !== undefined) commit(namespace, next);
    },
    applyDelta: (namespace, delta) => {
      if (
        !isValidCursor(delta.fromCursor) ||
        !isValidCursor(delta.toCursor) ||
        delta.fromCursor > delta.toCursor
      ) {
        return "invalid";
      }
      if (isScopeBlocked(namespace, delta.scopeId)) return "stale";
      const current = own(scopesOf(namespace), delta.scopeId);
      const gap = gapKey(namespace, delta.scopeId);
      if (current?.syncState === "resync_needed") {
        gapEnds.set(gap, Math.max(gapEnds.get(gap) ?? 0, delta.toCursor));
        return "gap";
      }
      const cursor = current?.cursor ?? 0;
      if (delta.toCursor <= cursor) return "stale";
      if (current === undefined || delta.fromCursor > cursor) {
        gapEnds.set(gap, delta.toCursor);
        withScope(namespace, {
          scopeId: delta.scopeId,
          cursor,
          syncState: "resync_needed",
          entities: current?.entities ?? NO_ENTITIES,
        });
        return "gap";
      }
      withScope(namespace, {
        ...current,
        cursor: delta.toCursor,
        entities: applyChanges(current.entities, delta),
      });
      return "applied";
    },
    applyLiveSnapshot: (namespace, snapshot) => {
      if (!isValidCursor(snapshot.cursor)) return;
      if (isScopeBlocked(namespace, snapshot.scopeId)) return;
      const current = own(scopesOf(namespace), snapshot.scopeId);
      // A live snapshot behind held rows is an answer overtaken by deltas already applied.
      if (
        current !== undefined &&
        current.syncState !== "cached" &&
        current.cursor > snapshot.cursor
      ) {
        return;
      }
      const gap = gapKey(namespace, snapshot.scopeId);
      const gapEnd = current?.syncState === "resync_needed" ? gapEnds.get(gap) : undefined;
      // Rows from before the gap's end are still complete up to their cursor; the gap stays open.
      const syncState = gapEnd !== undefined && snapshot.cursor < gapEnd ? "resync_needed" : "live";
      const entities = shareEntities(current?.entities ?? NO_ENTITIES, snapshot.entities);
      if (
        current?.syncState === syncState &&
        current.cursor === snapshot.cursor &&
        current.entities === entities
      ) {
        return;
      }
      if (syncState === "live") gapEnds.delete(gap);
      withScope(namespace, {
        scopeId: snapshot.scopeId,
        cursor: snapshot.cursor,
        syncState,
        entities,
      });
    },
    evictScope: (namespace, scopeId) => {
      rememberBounded(evictedScopes, gapKey(namespace, scopeId));
      retained.get(syncNamespaceKey(namespace))?.delete(scopeId);
      dropScopes(namespace, (held) => held === scopeId);
    },
    admitScope: (namespace, scopeId) => {
      if (evicted.has(syncNamespaceKey(namespace))) return;
      evictedScopes.delete(gapKey(namespace, scopeId));
      retained.get(syncNamespaceKey(namespace))?.add(scopeId);
    },
    isEvicted: (namespace, scopeId) =>
      scopeId === undefined
        ? evicted.has(syncNamespaceKey(namespace))
        : isScopeBlocked(namespace, scopeId),
    retainScopes: (namespace, allowedScopeIds) => {
      const allowed = new Set(allowedScopeIds);
      retained.set(syncNamespaceKey(namespace), allowed);
      for (const scopeId of allowed) {
        evictedScopes.delete(gapKey(namespace, scopeId));
      }
      dropScopes(namespace, (held) => !allowed.has(held));
    },
    evict: (namespace) => {
      const key = syncNamespaceKey(namespace);
      rememberBounded(evicted, key);
      retained.delete(key);
      const prefix = `${key}\u0000`;
      for (const gap of gapEnds.keys()) {
        if (gap.startsWith(prefix)) gapEnds.delete(gap);
      }
      for (const scopeKey of evictedScopes) {
        if (scopeKey.startsWith(prefix)) evictedScopes.delete(scopeKey);
      }
      commit(namespace, undefined);
    },
  };
}
