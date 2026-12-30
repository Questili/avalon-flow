/**
 * Where a scope's rows came from. `cached` is what this device kept from before, shown on a cold
 * start until the host answers; only a live snapshot makes a scope `live`.
 */
export type SyncState = "cached" | "live";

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

export interface ScopedSyncStore<R> {
  readonly getState: () => ScopedSyncState<R>;
  /**
   * Shows what this device kept, in one step, as `cached`. A scope the host already answered for
   * is left alone, so a late disk read never hides newer rows or claims to be live; so is a
   * session already evicted, so it never brings deleted rows back.
   */
  readonly hydrateFromSnapshot: (
    namespace: SyncNamespace,
    snapshot: { readonly scopes: ReadonlyArray<SyncScopeSnapshot<R>> },
  ) => void;
  /** The host's whole answer for a scope: replaces it in one step and makes it `live`. */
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
   * (its session evicted or the scope evicted).
   */
  readonly isEvicted: (namespace: SyncNamespace, scopeId?: string) => boolean;
  /** Forgets everything held for a session; see `SessionEvictor`. */
  readonly evict: (namespace: SyncNamespace) => void;
}

export function createScopedSyncStore<R>(): ScopedSyncStore<R> {
  let state: ScopedSyncState<R> = { namespaces: cloneNull() };
  const evicted = new Set<string>();
  const evictedScopes = new Set<string>();
  const rememberBounded = (set: Set<string>, key: string) => {
    set.delete(key);
    set.add(key);
    if (set.size > EVICTED_NAMESPACE_MEMORY) {
      set.delete(set.values().next().value!);
    }
  };
  const scopeKey = (namespace: SyncNamespace, scopeId: string) =>
    `${syncNamespaceKey(namespace)}\u0000${scopeId}`;
  const isScopeBlocked = (namespace: SyncNamespace, scopeId: string) =>
    evicted.has(syncNamespaceKey(namespace)) || evictedScopes.has(scopeKey(namespace, scopeId));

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
  };
  const scopesOf = (namespace: SyncNamespace) =>
    own(state.namespaces, syncNamespaceKey(namespace)) ?? NO_SCOPES;
  const withScope = (namespace: SyncNamespace, scope: SyncScope<R>) => {
    const next = cloneNull(scopesOf(namespace));
    next[scope.scopeId] = scope;
    commit(namespace, next);
  };

  return {
    getState: () => state,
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
    applyLiveSnapshot: (namespace, snapshot) => {
      if (!isValidCursor(snapshot.cursor)) return;
      if (isScopeBlocked(namespace, snapshot.scopeId)) return;
      const current = own(scopesOf(namespace), snapshot.scopeId);
      if (
        current !== undefined &&
        current.syncState !== "cached" &&
        current.cursor > snapshot.cursor
      ) {
        return;
      }
      const entities = shareEntities(current?.entities ?? NO_ENTITIES, snapshot.entities);
      if (
        current?.syncState === "live" &&
        current.cursor === snapshot.cursor &&
        current.entities === entities
      ) {
        return;
      }
      withScope(namespace, {
        scopeId: snapshot.scopeId,
        cursor: snapshot.cursor,
        syncState: "live",
        entities,
      });
    },
    evictScope: (namespace, scopeId) => {
      rememberBounded(evictedScopes, scopeKey(namespace, scopeId));
      const held = scopesOf(namespace);
      if (!Object.hasOwn(held, scopeId)) return;
      const next = cloneNull(held);
      delete next[scopeId];
      commit(namespace, next);
    },
    admitScope: (namespace, scopeId) => {
      if (evicted.has(syncNamespaceKey(namespace))) return;
      evictedScopes.delete(scopeKey(namespace, scopeId));
    },
    isEvicted: (namespace, scopeId) =>
      scopeId === undefined
        ? evicted.has(syncNamespaceKey(namespace))
        : isScopeBlocked(namespace, scopeId),
    evict: (namespace) => {
      const key = syncNamespaceKey(namespace);
      rememberBounded(evicted, key);
      const prefix = `${key}\u0000`;
      for (const entry of evictedScopes) {
        if (entry.startsWith(prefix)) evictedScopes.delete(entry);
      }
      commit(namespace, undefined);
    },
  };
}
