import type {
  EnvironmentId,
  KinChatTaskRef,
  KinDealRow,
  KinDocKind,
  KinDocListRow,
  KinDocRow,
  KinFileId,
  KinFileItem,
  KinOrgId,
  KinPartyRow,
  KinProjectRow,
  KinRecord,
  KinRecordKey,
  KinRecordRef,
  KinWorkPrincipal,
} from "@t3tools/contracts";

/** Loaded work metadata available before `kin.work.get` resolves. */
export type KinWorkSeed =
  | { readonly kind: "record"; readonly record: KinRecord }
  | { readonly kind: "taskRef"; readonly task: KinChatTaskRef };

/** Loaded doc metadata available from Files or doc lists before `kin.docs.get` resolves. */
export interface KinDocSeed {
  readonly key: KinRecordKey;
  readonly title: string;
  readonly updatedAt: string;
  readonly sensitive?: boolean;
  readonly whatWeSell?: true;
  readonly archived?: boolean;
  readonly owner?: KinWorkPrincipal;
  readonly party?: KinRecordRef;
  readonly project?: KinRecordRef;
  readonly company?: true;
  readonly kind?: KinDocKind;
  readonly latestSummary?: string;
}

export interface KinRowSeedMap {
  readonly work: KinWorkSeed;
  readonly client: KinPartyRow;
  readonly project: KinProjectRow;
  readonly deal: KinDealRow;
  readonly doc: KinDocSeed;
  readonly file: KinFileItem;
}

export type KinRowSeedKind = keyof KinRowSeedMap;

export interface KinRowSeedScope {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  /** Active viewer's person id (`kinAccessMeAtom`); null never stores or returns seeds. */
  readonly viewer: string | null;
  /** Session generation (`environmentSessionGenerationAtom`); a new session clears prior seeds. */
  readonly sessionGen?: number | null;
}

export const KIN_ROW_SEED_CAP = 200;

const KIN_ROW_SEED_KINDS: ReadonlyArray<KinRowSeedKind> = [
  "work",
  "client",
  "project",
  "deal",
  "doc",
  "file",
];

/** Extracts a doc seed from a Files list item when it represents a Kin doc. */
export function kinDocSeedFromFile(item: KinFileItem): KinDocSeed | null {
  if (item.doc === undefined) return null;
  return {
    key: item.doc.key,
    title: item.name,
    updatedAt: item.changedAt,
    sensitive: item.audience === "owners" || item.narrower === true,
    ...(item.doc.whatWeSell === true ? { whatWeSell: true } : {}),
    ...(item.trashed !== undefined ? { archived: true } : {}),
  };
}

/** Extracts a doc seed from a doc list row. */
export function kinDocSeedFromRow(row: KinDocRow | KinDocListRow): KinDocSeed {
  return {
    key: row.key,
    title: row.title,
    updatedAt: row.updatedAt,
    sensitive: row.sensitive || row.sensitiveInherited === true,
    ...(row.whatWeSell === true ? { whatWeSell: true } : {}),
    ...(row.archived ? { archived: true } : {}),
    owner: row.owner,
    ...(row.party === undefined ? {} : { party: row.party }),
    ...(row.project === undefined ? {} : { project: row.project }),
    ...(row.company === true ? { company: true } : {}),
    ...(row.kind === undefined ? {} : { kind: row.kind }),
    ...(row.latest.summary === "" ? {} : { latestSummary: row.latest.summary }),
  };
}

interface StoredEntry<K extends KinRowSeedKind> {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly viewer: string;
  readonly id: string;
  readonly value: KinRowSeedMap[K];
}

interface EnvironmentCursor {
  readonly viewer: string | null;
  readonly sessionGen: number | null;
}

const seedKey = (environmentId: EnvironmentId, orgId: KinOrgId, viewer: string, id: string) =>
  JSON.stringify([environmentId, orgId, viewer, id]);

export interface KinRowSeedIndex {
  readonly syncEnvironment: (
    environmentId: EnvironmentId,
    viewer: string | null,
    sessionGen?: number | null,
  ) => void;
  readonly put: <K extends KinRowSeedKind>(
    scope: KinRowSeedScope,
    kind: K,
    id: K extends "file" ? KinFileId : KinRecordKey,
    value: KinRowSeedMap[K],
  ) => void;
  readonly get: <K extends KinRowSeedKind>(
    scope: KinRowSeedScope,
    kind: K,
    id: K extends "file" ? KinFileId : KinRecordKey,
  ) => KinRowSeedMap[K] | null;
  readonly evict: (
    target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId },
    kind: KinRowSeedKind | "any",
    id: string,
  ) => void;
  readonly clearEnvironment: (environmentId: EnvironmentId) => void;
  readonly clearOrg: (environmentId: EnvironmentId, orgId: KinOrgId) => void;
  readonly clearAll: () => void;
  readonly size: (kind?: KinRowSeedKind) => number;
}

/**
 * Bounded, viewer-scoped in-memory row seed index.
 * Entries are keyed by environment, org, active viewer person id, entity kind, and record/file id,
 * with per-kind LRU eviction and immediate clearing on viewer switch or session reset.
 */
export function createKinRowSeedIndex(options?: { readonly capPerKind?: number }): KinRowSeedIndex {
  const capPerKind = Math.max(1, options?.capPerKind ?? KIN_ROW_SEED_CAP);
  const envState = new Map<EnvironmentId, EnvironmentCursor>();
  const buckets: { [K in KinRowSeedKind]: Map<string, StoredEntry<K>> } = {
    work: new Map(),
    client: new Map(),
    project: new Map(),
    deal: new Map(),
    doc: new Map(),
    file: new Map(),
  };

  const clearEnvironment = (environmentId: EnvironmentId) => {
    for (const kind of KIN_ROW_SEED_KINDS) {
      const bucket = buckets[kind];
      for (const [k, entry] of bucket) {
        if (entry.environmentId === environmentId) bucket.delete(k);
      }
    }
  };

  const clearOrg = (environmentId: EnvironmentId, orgId: KinOrgId) => {
    for (const kind of KIN_ROW_SEED_KINDS) {
      const bucket = buckets[kind];
      for (const [k, entry] of bucket) {
        if (entry.environmentId === environmentId && entry.orgId === orgId) bucket.delete(k);
      }
    }
  };

  const syncEnvironment = (
    environmentId: EnvironmentId,
    viewer: string | null,
    sessionGen?: number | null,
  ) => {
    const normalizedViewer = viewer === null || viewer === "" ? null : viewer;
    const prev = envState.get(environmentId);
    const nextGen = sessionGen ?? prev?.sessionGen ?? null;
    if (normalizedViewer === null) {
      if (prev !== undefined) clearEnvironment(environmentId);
      envState.set(environmentId, { viewer: null, sessionGen: nextGen });
      return;
    }
    if (
      prev !== undefined &&
      (prev.viewer !== normalizedViewer ||
        (sessionGen !== undefined &&
          sessionGen !== null &&
          prev.sessionGen !== null &&
          prev.sessionGen !== sessionGen))
    ) {
      clearEnvironment(environmentId);
    }
    envState.set(environmentId, { viewer: normalizedViewer, sessionGen: nextGen });
  };

  const put: KinRowSeedIndex["put"] = (scope, kind, id, value) => {
    syncEnvironment(scope.environmentId, scope.viewer, scope.sessionGen);
    if (scope.viewer === null || scope.viewer === "") return;
    const bucket = buckets[kind] as Map<string, StoredEntry<typeof kind>>;
    const key = seedKey(scope.environmentId, scope.orgId, scope.viewer, id);
    const existing = bucket.get(key);
    // Keep a full KinRecord over a lighter KinChatTaskRef from inbox chats.
    if (
      kind === "work" &&
      existing !== undefined &&
      (existing.value as KinWorkSeed).kind === "record" &&
      (value as KinWorkSeed).kind === "taskRef"
    ) {
      bucket.delete(key);
      bucket.set(key, existing);
      return;
    }
    bucket.delete(key);
    bucket.set(key, {
      environmentId: scope.environmentId,
      orgId: scope.orgId,
      viewer: scope.viewer,
      id,
      value,
    });
    while (bucket.size > capPerKind) {
      const oldest = bucket.keys().next().value;
      if (oldest === undefined) break;
      bucket.delete(oldest);
    }
  };

  const get: KinRowSeedIndex["get"] = (scope, kind, id) => {
    syncEnvironment(scope.environmentId, scope.viewer, scope.sessionGen);
    if (scope.viewer === null || scope.viewer === "") return null;
    const bucket = buckets[kind] as Map<string, StoredEntry<typeof kind>>;
    const key = seedKey(scope.environmentId, scope.orgId, scope.viewer, id);
    const entry = bucket.get(key);
    if (entry === undefined || entry.viewer !== scope.viewer) return null;
    bucket.delete(key);
    bucket.set(key, entry);
    return entry.value;
  };

  const evict: KinRowSeedIndex["evict"] = (target, kind, id) => {
    const kinds = kind === "any" ? KIN_ROW_SEED_KINDS : [kind];
    for (const k of kinds) {
      const bucket = buckets[k];
      for (const [entryKey, entry] of bucket) {
        if (
          entry.environmentId === target.environmentId &&
          entry.orgId === target.orgId &&
          entry.id === id
        ) {
          bucket.delete(entryKey);
        }
      }
    }
  };

  const clearAll = () => {
    for (const kind of KIN_ROW_SEED_KINDS) buckets[kind].clear();
    envState.clear();
  };

  const size = (kind?: KinRowSeedKind) => {
    if (kind !== undefined) return buckets[kind].size;
    let total = 0;
    for (const k of KIN_ROW_SEED_KINDS) total += buckets[k].size;
    return total;
  };

  return {
    syncEnvironment,
    put,
    get,
    evict,
    clearEnvironment,
    clearOrg,
    clearAll,
    size,
  };
}

const seedsByRuntime = new WeakMap<object, KinRowSeedIndex>();

/** One viewer-scoped row seed index per connection runtime. */
export function kinRowSeedsFor(runtime: object): KinRowSeedIndex {
  let index = seedsByRuntime.get(runtime);
  if (index === undefined) {
    index = createKinRowSeedIndex();
    seedsByRuntime.set(runtime, index);
  }
  return index;
}
