import {
  KIN_SCOPE_COMPANY,
  type KinAgentId,
  type KinMemoryItemId,
  type KinMemoryRules,
  type KinOrgId,
  KinRecordId,
  type KinScopeId,
  MemoryItemHead,
  type MemoryItemKind,
  kinProjectScopeId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import * as KinLevels from "../lead/KinLevels.ts";
import { isSealed } from "../replay/sealed.ts";
import { sha256Hex, shortHash } from "../shortHash.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { withRuns } from "../triggers/deferralRuns.ts";
import { buildIndex, indexIsStale } from "./buildIndex.ts";
import {
  memoryDateMillis as dateMillis,
  openBy,
  parseFrontMatter,
  reviewOverdueBy,
} from "./frontMatter.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import { leadOwner, readableFiles } from "./quoteAccess.ts";
import type { WriteEpisode } from "./writeFailure.ts";

export class MemoryError extends Schema.TaggedError<MemoryError>()("MemoryError", {
  orgId: Schema.String,
  operation: Schema.String,
  cause: Schema.optional(Schema.Defect()),
  reason: Schema.optional(Schema.String),
}) {}

const failureFields = {
  orgId: Schema.String,
  operation: Schema.String,
  reason: Schema.String,
  path: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
};

export class MemoryCheckoutInvalid extends Schema.TaggedError<MemoryCheckoutInvalid>()(
  "MemoryCheckoutInvalid",
  failureFields,
) {}
export class MemoryConfigError extends Schema.TaggedError<MemoryConfigError>()(
  "MemoryConfigError",
  failureFields,
) {}
export class MemorySyncConflict extends Schema.TaggedError<MemorySyncConflict>()(
  "MemorySyncConflict",
  failureFields,
) {}
export class MemoryQueryDecodeError extends Schema.TaggedError<MemoryQueryDecodeError>()(
  "MemoryQueryDecodeError",
  failureFields,
) {}

class MemoryChangeHeadInvalid extends Schema.TaggedError<MemoryChangeHeadInvalid>()(
  "MemoryChangeHeadInvalid",
  { orgId: Schema.String },
) {}

interface ChangedItem {
  readonly path: string;
  readonly at: number;
  readonly subject: string;
  readonly coding: boolean;
  readonly head?: MemoryItemHead;
}

type MemoryFailure =
  | MemoryError
  | MemoryCheckoutInvalid
  | MemoryConfigError
  | MemorySyncConflict
  | MemoryQueryDecodeError;

export class MemoryNotFound extends Schema.TaggedError<MemoryNotFound>()("MemoryNotFound", {
  orgId: Schema.String,
  id: Schema.String,
}) {}

export class MemoryDuplicateId extends Schema.TaggedError<MemoryDuplicateId>()(
  "MemoryDuplicateId",
  {
    orgId: Schema.String,
    id: Schema.String,
  },
) {}

export class MemoryBlobTooLarge extends Schema.TaggedError<MemoryBlobTooLarge>()(
  "MemoryBlobTooLarge",
  {
    orgId: Schema.String,
    path: Schema.String,
    size: Schema.Number,
  },
) {}

export interface MemoryPaths {
  readonly writer: string;
  readonly read: string;
}

export type LeadView = {
  readonly lead: KinAgentId;
  readonly wakeup?: string | undefined;
  readonly latest?: true;
};
export type MemoryView = LeadView | "triggers";
export const shadowBranch = (agentId: string) => `kin/shadow/${agentId}`;

/** Maps a Kin memory branch name (`main`, `kin/shadow/<agent>`, `dream/<date>`) to its `KinScopeId`. */
export const scopeForBranch = (branch: string, defaultBranch = "main"): KinScopeId => {
  if (branch === defaultBranch || branch === "main") return KIN_SCOPE_COMPANY;
  if (branch.startsWith("kin/shadow/")) {
    return kinProjectScopeId(KinRecordId.make(`shadow:${branch.slice("kin/shadow/".length)}`));
  }
  if (branch.startsWith("dream/")) {
    return kinProjectScopeId(KinRecordId.make(`dream:${branch.slice("dream/".length)}`));
  }
  return kinProjectScopeId(KinRecordId.make(`branch:${branch.replace(/\s+/g, "_")}`));
};

const EMPTY_MEMORY_HEAD = sha256Hex("kin-memory-empty");

/** Deterministic revision hash for a scope's `(path, sha256)` map. */
export const computeScopeHead = (
  slots: ReadonlyMap<string, { readonly sha256: string }>,
): string => {
  if (slots.size === 0) return EMPTY_MEMORY_HEAD;
  const lines = [...slots.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([file, entry]) => `${file}\0${entry.sha256}`);
  return sha256Hex(lines.join("\n"));
};

export interface MemoryQuery {
  readonly text?: string;
  readonly kind?: MemoryItemKind;
  readonly status?: MemoryItemHead["status"];
  readonly dueBefore?: string;
  readonly dueAfter?: string;
  readonly reviewOverdue?: boolean;
  readonly saidBy?: string;
  readonly linksTo?: string;
  readonly excludeInvalid?: boolean;
  readonly limit?: number;
}

export const matchesMemoryText = ({ head, body }: MemoryCache.MemoryItem, needle: string) =>
  head.title.toLowerCase().includes(needle) ||
  (head.what?.toLowerCase().includes(needle) ?? false) ||
  body.toLowerCase().includes(needle);

export class MemoryRecoveryHooks extends Context.Service<
  MemoryRecoveryHooks,
  {
    readonly notify: (notice: {
      orgId: KinOrgId;
      branch: string;
      reason: string;
      conflictBranch?: string;
      /** What the owner reads in Host status, in plain words; otherwise only logged. */
      owner?: string;
      /** Only instructions requiring the owner's action also go to chat. */
      needsAction?: true;
      /** A loss must remain recorded after quiet informational updates age out. */
      dataLost?: true;
      /** Rule review changes can replace or clear a previously pending review. */
      rules?: true;
      /** The agent whose turn a restart cut, so the owner's line names it. */
      restartOf?: KinAgentId;
      restartWakeupId?: string;
    }) => Effect.Effect<void>;
    readonly writeEpisode?: WriteEpisode;
  }
>()("t3/kin/memory/Memory/MemoryRecoveryHooks") {}

export interface MemorySyncSnapshot {
  readonly head: string;
  readonly items: ReadonlyArray<MemoryCache.MemoryItem>;
  readonly duplicateIds: ReadonlySet<string>;
}

/** Sees the `triggers` view on every load and owns its own once-per-head, retry and failure handling. */
export class MemorySyncHooks extends Context.Reference<{
  readonly syncItems: (orgId: KinOrgId, snapshot: MemorySyncSnapshot) => Effect.Effect<void>;
}>("t3/kin/memory/Memory/MemorySyncHooks", {
  defaultValue: () => ({ syncItems: () => Effect.void }),
}) {}

export class Memory extends Context.Service<
  Memory,
  {
    readonly withWriterLock: <A, E>(
      orgId: KinOrgId,
      effect: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E>;
    readonly anchor: (
      orgId: KinOrgId,
      branch: string,
      initial?: string,
    ) => Effect.Effect<string, MemoryFailure>;
    /** Server-only; never register as an agent tool. */
    readonly record: (
      orgId: KinOrgId,
      branch: string,
      previous: string,
      head: string,
    ) => Effect.Effect<void, MemoryFailure>;
    readonly forgetBranch?: (orgId: KinOrgId, branch: string) => Effect.Effect<void, MemoryFailure>;
    readonly recover: (orgId: KinOrgId) => Effect.Effect<void, MemoryFailure>;
    readonly checkoutPaths: (orgId: KinOrgId) => Effect.Effect<MemoryPaths, MemoryFailure>;
    /**
     * Loads the waking lead's view from `ScopedMemoryStore` and prepares an isolated scratch folder
     * (`memory-read-<lead>`) when the turn has file tools.
     */
    readonly prepareWakeup: (
      orgId: KinOrgId,
      wakeupId?: string,
      view?: LeadView,
      turn?: { readonly scope: Scope.Scope; readonly files: boolean },
    ) => Effect.Effect<
      { head: string; rulesHead?: string; indexAsOf: DateTime.Utc; read: string },
      MemoryFailure
    >;
    /**
     * A shared turn's folder, `memory-read-<lead>-c<chat>`: holds no memory, keeps agent files
     * across turns while the chat's readers match (`audienceKey`), and swaps fresh when readers
     * change or on `reset`.
     */
    readonly chatCheckout: (
      orgId: KinOrgId,
      lead: KinAgentId,
      chat: string,
      options: { readonly reset: true; readonly outside?: true } | { readonly audienceKey: string },
    ) => Effect.Effect<string, MemoryFailure>;
    readonly changedItems?: (
      orgId: KinOrgId,
      from: string,
      to: string,
      options: { readonly limit: number; readonly excludeSubjects: ReadonlySet<string> },
    ) => Effect.Effect<
      { readonly items: ReadonlyArray<ChangedItem>; readonly overflow: number },
      MemoryFailure | MemoryChangeHeadInvalid
    >;
    readonly readPromptSnapshot: (
      orgId: KinOrgId,
      expectedHead: string,
      view?: LeadView,
      rulesHead?: string,
    ) => Effect.Effect<
      {
        readonly rules: string;
        readonly index: string;
        readonly items: ReadonlyArray<MemoryItemHead>;
        readonly bodies: ReadonlyMap<string, string>;
      },
      MemoryFailure
    >;
    readonly standingChange: (
      orgId: KinOrgId,
      head: string,
    ) => Effect.Effect<{ readonly at: number } | undefined, MemoryFailure>;
    readonly readIndex: (orgId: KinOrgId) => Effect.Effect<string, MemoryFailure>;
    readonly readRules: (orgId: KinOrgId) => Effect.Effect<string, MemoryFailure>;
    readonly readRulesBook: (
      orgId: KinOrgId,
      head: string,
    ) => Effect.Effect<
      {
        readonly book: KinMemoryRules;
        readonly present: boolean;
        readonly oversizedBytes?: number;
      },
      MemoryFailure
    >;
    readonly readItem: (
      orgId: KinOrgId,
      id: KinMemoryItemId,
      view?: MemoryView,
      admit?: (item: MemoryCache.MemoryItem) => boolean,
    ) => Effect.Effect<MemoryCache.MemoryItem, MemoryFailure | MemoryNotFound | MemoryDuplicateId>;
    readonly readItemQuietly: (
      orgId: KinOrgId,
      id: KinMemoryItemId,
      view?: MemoryView,
    ) => Effect.Effect<MemoryCache.MemoryItem, MemoryFailure | MemoryNotFound | MemoryDuplicateId>;
    readonly items: (
      orgId: KinOrgId,
      view?: MemoryView,
    ) => Effect.Effect<ReadonlyArray<MemoryCache.MemoryItem>, MemoryFailure>;
    readonly snapshotItems: (
      orgId: KinOrgId,
    ) => Effect.Effect<ReadonlyArray<MemoryCache.MemoryItem> | undefined>;
    readonly query: (
      orgId: KinOrgId,
      query: MemoryQuery,
      view?: MemoryView,
    ) => Effect.Effect<
      ReadonlyArray<MemoryItemHead & { readonly duplicate: boolean }>,
      MemoryFailure
    >;
    readonly rebuildIndex: (orgId: KinOrgId) => Effect.Effect<void, MemoryFailure>;
    readonly rebuildCache: (orgId: KinOrgId) => Effect.Effect<void, MemoryFailure>;
    /** Access to the underlying `ScopedMemoryStore` for writers and maintenance. */
    readonly store?: ScopedMemoryStore.ScopedMemoryStore["Service"];
  }
>()("t3/kin/memory/Memory") {}

const decodeHead = Schema.decodeEffect(MemoryItemHead);

export const folders: ReadonlyArray<string> = ScopedMarkdownMemory.MEMORY_ITEM_FOLDERS;
export const maxBlobBytes = ScopedMarkdownMemory.LARGE_SLOT_CHARS;

interface Snapshot extends MemorySyncSnapshot {
  readonly branch: string;
  readonly files: ReadonlyMap<string, string>;
  readonly sha256s: ReadonlyMap<string, string>;
  readonly rulesPresent: boolean;
  index?: string;
}

const make = Effect.gen(function* () {
  const config = yield* MemoryConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const syncHooks = yield* MemorySyncHooks;
  const refresh = yield* KinRefreshObserver;
  const mainBranch = config.defaultBranch ?? "main";

  const providedStore = yield* Effect.serviceOption(ScopedMemoryStore.ScopedMemoryStore);
  const store: ScopedMemoryStore.ScopedMemoryStore["Service"] = Option.isSome(providedStore)
    ? providedStore.value
    : yield* Effect.gen(function* () {
        const blobs = BlobStore.layer(path.join(config.baseDirectory, "blobs"));
        const fallbackLayer = ScopedMemoryStore.layer.pipe(
          Layer.provide(ScopedMarkdownMemory.layer),
          Layer.provide(blobs),
          Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
        );
        const built = yield* Layer.build(fallbackLayer);
        return Context.get(built, ScopedMemoryStore.ScopedMemoryStore);
      });

  const locks = new Map<KinOrgId, Semaphore.Semaphore>();
  const writerLocks = new Map<KinOrgId, Semaphore.Semaphore>();
  const lockIn = (map: Map<KinOrgId, Semaphore.Semaphore>) => {
    const get = (orgId: KinOrgId) => {
      const existing = map.get(orgId);
      if (existing) return existing;
      const created = Semaphore.makeUnsafe(1);
      map.set(orgId, created);
      return created;
    };
    return <A, E>(orgId: KinOrgId, effect: Effect.Effect<A, E>) =>
      get(orgId).withPermits(1)(effect);
  };
  const locked = lockIn(locks);
  const withWriterLock = lockIn(writerLocks);

  const snapshots = new Map<string, Snapshot>();
  const importedOrgs = new Set<KinOrgId>();
  const snapshotKey = (orgId: KinOrgId, branch: string) => `${orgId}\0${branch}`;

  const fail = (orgId: KinOrgId, operation: string) => (cause: unknown) =>
    new MemoryError({ orgId, operation, cause });

  const io = <A, E>(orgId: KinOrgId, operation: string, effect: Effect.Effect<A, E>) =>
    effect.pipe(Effect.mapError(fail(orgId, operation)));

  const pathsFor = (orgId: KinOrgId): Effect.Effect<MemoryPaths, MemoryFailure> => {
    const repo = config.repositories.find((entry) => entry.orgId === orgId);
    const segment = repo?.path ?? encodeURIComponent(orgId);
    const root = path.join(config.baseDirectory, segment);
    return Effect.succeed({
      writer: path.join(root, "memory"),
      read: path.join(root, "memory-read"),
    });
  };

  const readDirFor = (paths: { read: string }, view?: LeadView) => {
    if (view === undefined) return paths.read;
    const name = /^[A-Za-z0-9_-]{1,80}$/.test(view.lead) ? view.lead : shortHash(view.lead, 32);
    return path.join(path.dirname(paths.read), `memory-read-${name}`);
  };

  const leadLevel = (orgId: KinOrgId, lead: KinAgentId) =>
    KinLevels.effectiveLevel({ orgId, agentId: lead }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(fail(orgId, "leadLevel")),
    );

  const liveLeads = (orgId: KinOrgId) =>
    sql<{ agentId: KinAgentId }>`SELECT agent_id AS "agentId" FROM kin_agents
      WHERE org_id = ${orgId} AND role = 'lead' AND retired_at IS NULL
      ORDER BY agent_id`.pipe(
      Effect.map((rows) => rows.map((row) => row.agentId)),
      Effect.mapError(fail(orgId, "liveLeads")),
    );

  const branchFor = Effect.fn("Memory.branchFor")(function* (orgId: KinOrgId, view?: LeadView) {
    if (view === undefined) return mainBranch;
    const level =
      view.wakeup === undefined
        ? yield* leadLevel(orgId, view.lead)
        : yield* KinLevels.wakeupLevel({ orgId, agentId: view.lead, wakeupId: view.wakeup }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(fail(orgId, "wakeupLevel")),
          );
    return level === "L0" ? shadowBranch(view.lead) : mainBranch;
  });

  /**
   * Idempotent live-host upgrade helper: if `kin_memory_slots` is empty for `orgId` and a legacy
   * local checkout exists on disk (`<baseDirectory>/<org>/memory` or `memory-read`), imports all
   * valid markdown files into `ScopedMemoryStore` under `KIN_SCOPE_COMPANY` so zero items are lost.
   */
  const importLegacyCheckoutIfEmpty = Effect.fn("Memory.importLegacyCheckoutIfEmpty")(function* (
    orgId: KinOrgId,
  ) {
    if (importedOrgs.has(orgId)) return;
    const hasSlots = yield* io(orgId, "importCheck", store.hasAnySlots(orgId));
    if (hasSlots) {
      importedOrgs.add(orgId);
      return;
    }
    const paths = yield* pathsFor(orgId);
    const candidates = [paths.writer, paths.read];
    let sourceDir: string | undefined;
    for (const candidate of candidates) {
      const stat = yield* fs.lstat(candidate).pipe(Effect.orElseSucceed(() => undefined));
      if (stat?.type === "Directory") {
        sourceDir = candidate;
        break;
      }
    }
    if (sourceDir === undefined) {
      importedOrgs.add(orgId);
      return;
    }
    const [orgRow] = yield* sql`SELECT 1 FROM kin_orgs WHERE org_id = ${orgId} LIMIT 1`.pipe(
      Effect.orElseSucceed(() => []),
    );
    if (orgRow === undefined) return;
    const admitted = new Set<KinScopeId>([KIN_SCOPE_COMPANY]);
    let imported = 0;
    const walk: (dir: string, prefix: string) => Effect.Effect<void, MemoryFailure> = Effect.fn(
      "Memory.importWalk",
    )(function* (dir: string, prefix: string) {
      const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
      for (const name of entries.toSorted()) {
        if (name === ".git" || name.startsWith(".")) continue;
        const full = path.join(dir, name);
        const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => undefined));
        if (stat === undefined || stat.type === "SymbolicLink") continue;
        const rel = prefix === "" ? name : `${prefix}/${name}`;
        if (stat.type === "Directory") {
          yield* walk(full, rel);
          continue;
        }
        if (stat.type !== "File") continue;
        const allowed =
          rel === "MEMORY.md" ||
          rel === "RULES.md" ||
          ScopedMarkdownMemory.isAllowedMemoryPath(rel);
        if (!allowed) continue;
        const content = yield* fs.readFileString(full).pipe(Effect.orElseSucceed(() => undefined));
        if (content === undefined) continue;
        const wrote = yield* store
          .write(
            { orgId, scopeId: KIN_SCOPE_COMPANY, path: rel },
            { content, by: "system", admitted },
          )
          .pipe(
            Effect.as(true),
            Effect.catch((error) =>
              Effect.logWarning("Kin skipped invalid legacy memory file during import", {
                orgId,
                path: rel,
                error: String(error),
              }).pipe(Effect.as(false)),
            ),
          );
        if (wrote) imported += 1;
      }
    });
    yield* walk(sourceDir, "");
    if (imported > 0) {
      const slots = yield* io(
        orgId,
        "importHead",
        store.readScope(orgId, KIN_SCOPE_COMPANY, admitted),
      );
      const head = computeScopeHead(slots);
      yield* sql`INSERT INTO kin_memory_heads (org_id, branch, head)
        VALUES (${orgId}, ${mainBranch}, ${head})
        ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`.pipe(
        Effect.mapError(toPersistenceSqlError("Memory.importHead")),
        Effect.mapError(fail(orgId, "importHead")),
      );
      yield* Effect.logInfo("Kin imported legacy on-disk memory checkout into ScopedMemoryStore", {
        orgId,
        imported,
      });
    }
    importedOrgs.add(orgId);
  });

  const readScopeFiles = Effect.fn("Memory.readScopeFiles")(function* (
    orgId: KinOrgId,
    scopeId: KinScopeId,
  ) {
    const admitted = new Set<KinScopeId>([scopeId]);
    return yield* io(orgId, "readScope", store.readScope(orgId, scopeId, admitted));
  });

  const parseItems = Effect.fn("Memory.parseItems")(function* (
    orgId: KinOrgId,
    files: ReadonlyMap<string, string>,
    view?: LeadView,
  ) {
    const items: Array<MemoryCache.MemoryItem> = [];
    const seen = new Set<string>();
    const duplicateIds = new Set<string>();
    const effectiveFiles = new Map(files);
    if (view !== undefined) {
      const owner = yield* leadOwner(orgId, view.lead).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => undefined),
      );
      const stripped = yield* readableFiles(
        orgId,
        owner,
        [...effectiveFiles.entries()].map(([file, text]) => ({ path: file, text })),
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => new Map<string, string>()),
      );
      for (const [file, text] of stripped) effectiveFiles.set(file, text);
    }
    for (const [file, content] of [...effectiveFiles.entries()].toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (!ScopedMarkdownMemory.isMemoryItemPath(file)) continue;
      const parsed = yield* parseFrontMatter(orgId, file, content).pipe(Effect.result);
      if (parsed._tag === "Failure") continue;
      const headResult = yield* decodeHead({
        ...parsed.success.frontMatter,
        orgId,
        path: file,
      }).pipe(Effect.result);
      if (headResult._tag === "Failure") continue;
      const head = headResult.success;
      if (seen.has(head.id)) duplicateIds.add(head.id);
      seen.add(head.id);
      items.push({ head, body: parsed.success.body });
    }
    return { items, duplicateIds };
  });

  const buildSnapshotFromSlots = Effect.fn("Memory.buildSnapshotFromSlots")(function* (
    orgId: KinOrgId,
    branch: string,
    slots: ReadonlyMap<string, ScopedMemoryStore.MemorySlotContent>,
    view?: LeadView,
  ) {
    const files = new Map<string, string>();
    const sha256s = new Map<string, string>();
    for (const [file, entry] of slots) {
      files.set(file, entry.content);
      sha256s.set(file, entry.sha256);
    }
    const { items, duplicateIds } = yield* parseItems(orgId, files, view);
    const head = computeScopeHead(slots);
    const snapshot: Snapshot = {
      branch,
      head,
      items,
      duplicateIds,
      files,
      sha256s,
      rulesPresent: files.has("rules.md"),
      ...(files.has("INDEX.md") ? { index: files.get("INDEX.md")! } : {}),
    };
    return snapshot;
  });

  const loadTriggersSnapshot = Effect.fn("Memory.loadTriggersSnapshot")(function* (
    orgId: KinOrgId,
  ) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const baseSlots = new Map(yield* readScopeFiles(orgId, KIN_SCOPE_COMPANY));
    const leads = yield* liveLeads(orgId);
    for (const agentId of leads) {
      const level = yield* leadLevel(orgId, agentId);
      if (level !== "L0") continue;
      const shadowSlots = yield* readScopeFiles(orgId, scopeForBranch(shadowBranch(agentId)));
      for (const [file, entry] of shadowSlots) baseSlots.set(file, entry);
    }
    const snapshot = yield* buildSnapshotFromSlots(orgId, "triggers", baseSlots);
    const key = snapshotKey(orgId, "triggers");
    const previous = snapshots.get(key);
    snapshots.set(key, snapshot);
    if (previous?.head !== snapshot.head) {
      yield* syncHooks.syncItems(orgId, snapshot);
    }
    return snapshot;
  });

  const load = Effect.fn("Memory.load")(function* (
    orgId: KinOrgId,
    force = false,
    view?: MemoryView,
  ): Effect.fn.Return<Snapshot, MemoryFailure> {
    if (view === "triggers") return yield* loadTriggersSnapshot(orgId);
    yield* importLegacyCheckoutIfEmpty(orgId);
    const branch = yield* branchFor(orgId, view);
    const key = snapshotKey(orgId, branch);
    const scopeId = scopeForBranch(branch, mainBranch);
    const baseSlots = new Map(yield* readScopeFiles(orgId, KIN_SCOPE_COMPANY));
    if (scopeId !== KIN_SCOPE_COMPANY) {
      const overlay = yield* readScopeFiles(orgId, scopeId);
      for (const [file, entry] of overlay) baseSlots.set(file, entry);
    }
    const head = computeScopeHead(baseSlots);
    const cached = snapshots.get(key);
    // Lead views filter quotes dynamically against live `kin_messages`, so never serve stale quotes.
    if (!force && view === undefined && cached !== undefined && cached.head === head) {
      return cached;
    }
    const snapshot = yield* buildSnapshotFromSlots(orgId, branch, baseSlots, view);
    snapshots.set(key, snapshot);
    if (branch === mainBranch) {
      const triggersSnapshot = yield* loadTriggersSnapshot(orgId);
      void triggersSnapshot;
    }
    return snapshot;
  });

  const anchor = Effect.fn("Memory.anchor")(function* (
    orgId: KinOrgId,
    branch: string,
    initial?: string,
  ) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const [row] = yield* sql<{ head: string }>`SELECT head FROM kin_memory_heads
      WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.anchor")),
      Effect.mapError(fail(orgId, "anchor")),
    );
    if (row !== undefined) return row.head;
    const scopeId = scopeForBranch(branch, mainBranch);
    const baseSlots = new Map(yield* readScopeFiles(orgId, KIN_SCOPE_COMPANY));
    if (scopeId !== KIN_SCOPE_COMPANY) {
      const overlay = yield* readScopeFiles(orgId, scopeId);
      for (const [file, entry] of overlay) baseSlots.set(file, entry);
    }
    const head = initial ?? computeScopeHead(baseSlots);
    yield* sql`INSERT INTO kin_memory_heads (org_id, branch, head)
      VALUES (${orgId}, ${branch}, ${head})
      ON CONFLICT (org_id, branch) DO NOTHING`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.anchorInsert")),
      Effect.mapError(fail(orgId, "anchor")),
    );
    snapshots.delete(snapshotKey(orgId, mainBranch));
    snapshots.delete(snapshotKey(orgId, "triggers"));
    return head;
  });

  const record = Effect.fn("Memory.record")(function* (
    orgId: KinOrgId,
    branch: string,
    previous: string,
    head: string,
  ) {
    const [existing] = yield* sql<{ head: string }>`SELECT head FROM kin_memory_heads
      WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.recordRead")),
      Effect.mapError(fail(orgId, "record")),
    );
    if (existing !== undefined && existing.head !== previous) {
      return yield* new MemorySyncConflict({
        orgId,
        operation: "record",
        reason: `Head for ${branch} moved from ${previous} to ${existing.head}`,
      });
    }
    yield* sql`INSERT INTO kin_memory_heads (org_id, branch, head)
      VALUES (${orgId}, ${branch}, ${head})
      ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.recordWrite")),
      Effect.mapError(fail(orgId, "record")),
    );
    snapshots.delete(snapshotKey(orgId, branch));
    snapshots.delete(snapshotKey(orgId, "triggers"));
    yield* refresh.touch(orgId, "memory");
  });

  const rebuildIndex = Effect.fn("Memory.rebuildIndex")(function* (
    orgId: KinOrgId,
    view?: LeadView,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const snapshot = yield* load(orgId, false, view);
    const reads = yield* cache.lastReads(orgId).pipe(
      Effect.catchTags({
        MemoryHistoryError: () =>
          Effect.logWarning("Could not load memory read history", { orgId }).pipe(
            Effect.as(Object.fromEntries<number>([])),
          ),
      }),
    );
    const ownerTimeZone = yield* cache.ownerTimeZone(orgId);
    const heads = yield* withRuns(
      orgId,
      snapshot.items.map(({ head }) => head),
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed(() => snapshot.items.map(({ head }) => head)),
    );
    const nextIndex = buildIndex(heads, reads, now, ownerTimeZone);
    snapshot.index = nextIndex;
    if (snapshot.branch === mainBranch) {
      yield* io(
        orgId,
        "rebuildIndex",
        store.write(
          { orgId, scopeId: KIN_SCOPE_COMPANY, path: "INDEX.md" },
          { content: nextIndex, by: "system", admitted: new Set([KIN_SCOPE_COMPANY]) },
        ),
      );
    }
    return nextIndex;
  });

  const query = Effect.fn("Memory.query")(function* (
    orgId: KinOrgId,
    q: MemoryQuery,
    view?: MemoryView,
  ) {
    for (const value of [q.dueBefore, q.dueAfter]) {
      if (value !== undefined && !Number.isFinite(dateMillis(value)))
        return yield* new MemoryQueryDecodeError({
          orgId,
          operation: "query",
          reason: "Invalid date bound",
        });
    }
    if (q.limit !== undefined && (!Number.isFinite(q.limit) || q.limit < 0))
      return yield* new MemoryQueryDecodeError({
        orgId,
        operation: "query",
        reason: "Limit must be finite and non-negative",
      });
    const now = yield* Clock.currentTimeMillis;
    const { items } = yield* load(orgId, false, view);
    const counts = new Map<string, number>();
    for (const { head } of items) counts.set(head.id, (counts.get(head.id) ?? 0) + 1);
    const needle = q.text?.toLowerCase();
    const matched =
      needle === undefined ? items : items.filter((item) => matchesMemoryText(item, needle));
    return matched
      .map((item) => ({ ...item.head, duplicate: (counts.get(item.head.id) ?? 0) > 1 }))
      .filter(
        (item) =>
          (q.kind === undefined || item.kind === q.kind) &&
          (q.status === undefined ||
            (q.status === "open" ? openBy(item, now) : item.status === q.status)) &&
          (!q.excludeInvalid || item.invalid_at === null) &&
          (q.dueBefore === undefined || dateMillis(item.due) <= dateMillis(q.dueBefore)) &&
          (q.dueAfter === undefined || dateMillis(item.due) >= dateMillis(q.dueAfter)) &&
          (q.reviewOverdue === undefined || reviewOverdueBy(item, now) === q.reviewOverdue) &&
          (q.saidBy === undefined || item.said_by === q.saidBy) &&
          (q.linksTo === undefined || item.links.includes(q.linksTo)),
      )
      .slice(0, q.limit === undefined ? undefined : Math.max(0, Math.floor(q.limit)));
  });

  const readItem = Effect.fn("Memory.readItem")(function* (
    orgId: KinOrgId,
    id: KinMemoryItemId,
    recordRead: boolean,
    view?: MemoryView,
    admit?: (item: MemoryCache.MemoryItem) => boolean,
  ) {
    const { items } = yield* load(orgId, false, view);
    const matches = items.filter(
      (item) =>
        (item.head.id === id || (recordRead && item.head.path === id)) && (admit?.(item) ?? true),
    );
    const item = matches[0];
    if (!item) return yield* new MemoryNotFound({ orgId, id });
    if (matches.length > 1) return yield* new MemoryDuplicateId({ orgId, id });
    const itemId = item.head.id;
    if (
      id !== itemId &&
      items.some((other) => other !== item && other.head.id === itemId && (admit?.(other) ?? true))
    )
      return yield* new MemoryDuplicateId({ orgId, id: itemId });
    if (recordRead)
      yield* cache.read(orgId, itemId).pipe(
        Effect.catchTags({
          MemoryHistoryError: () =>
            Effect.logWarning("Could not record memory read", { orgId, id: itemId }),
        }),
      );
    return item;
  });

  const prepareWakeup = Effect.fn("Memory.prepareWakeup")(function* (
    orgId: KinOrgId,
    _wakeupId?: string,
    view?: LeadView,
    turn?: { readonly scope: Scope.Scope; readonly files: boolean },
  ) {
    const snapshot = yield* load(orgId, false, view);
    const paths = yield* pathsFor(orgId);
    const readTarget = readDirFor(paths, view);
    if (turn?.files === true && !(yield* isSealed)) {
      yield* io(orgId, "prepareWakeup", fs.makeDirectory(readTarget, { recursive: true }));
    }
    const now = yield* Clock.currentTimeMillis;
    const ownerTimeZone = yield* cache.ownerTimeZone(orgId);
    if (snapshot.index === undefined || indexIsStale(snapshot.index, now)) {
      const reads = yield* cache.lastReads(orgId).pipe(Effect.orElseSucceed(() => ({})));
      const heads = yield* withRuns(
        orgId,
        snapshot.items.map(({ head }) => head),
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => snapshot.items.map(({ head }) => head)),
      );
      snapshot.index = buildIndex(heads, reads, now, ownerTimeZone);
    }
    const mainSnapshot =
      snapshot.branch === mainBranch ? snapshot : yield* load(orgId, false, undefined);
    return {
      head: snapshot.head,
      rulesHead: mainSnapshot.head,
      indexAsOf: DateTime.makeUnsafe(now),
      read: readTarget,
    };
  });

  const chatCheckout = Effect.fn("Memory.chatCheckout")(function* (
    orgId: KinOrgId,
    lead: KinAgentId,
    chat: string,
    options: { readonly reset: true; readonly outside?: true } | { readonly audienceKey: string },
  ) {
    const key = "outside" in options ? `outside\0${chat}` : chat;
    const folder = `${readDirFor(yield* pathsFor(orgId), { lead })}-c${shortHash(key, 16)}`;
    yield* io(orgId, "chatCheckout", fs.makeDirectory(path.dirname(folder), { recursive: true }));
    const audience = "audienceKey" in options ? options.audienceKey : undefined;
    const marker = `${folder}.audience`;
    const keep =
      audience !== undefined &&
      (yield* fs.exists(folder).pipe(Effect.orElseSucceed(() => false))) &&
      (yield* fs.readFileString(marker).pipe(
        Effect.map((stored) => stored === audience),
        Effect.orElseSucceed(() => false),
      ));
    if (!keep) {
      yield* io(orgId, "chatCheckout", fs.remove(folder, { recursive: true, force: true }));
      yield* io(orgId, "chatCheckout", fs.makeDirectory(folder, { recursive: true }));
      yield* io(
        orgId,
        "chatCheckout",
        audience === undefined
          ? fs.remove(marker, { force: true })
          : fs.writeFileString(marker, audience),
      );
    }
    return folder;
  });

  const readFile = Effect.fn("Memory.readFile")(function* (orgId: KinOrgId, file: string) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const content = yield* io(
      orgId,
      "readFile",
      store.read({ orgId, scopeId: KIN_SCOPE_COMPANY, path: file }, new Set([KIN_SCOPE_COMPANY])),
    );
    return content ?? "";
  });

  return Memory.of({
    store,
    withWriterLock,
    anchor: Effect.fn("Memory.anchorLocked")((orgId, branch, initial) =>
      locked(orgId, anchor(orgId, branch, initial)),
    ),
    record: Effect.fn("Memory.recordLocked")((orgId, branch, previous, head) =>
      locked(orgId, record(orgId, branch, previous, head)),
    ),
    forgetBranch: Effect.fn("Memory.forgetBranch")((orgId, branch) =>
      locked(
        orgId,
        sql`DELETE FROM kin_memory_heads WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
          Effect.mapError(toPersistenceSqlError("Memory.forgetBranch")),
          Effect.mapError(fail(orgId, "forgetBranch")),
          Effect.andThen(
            Effect.sync(() => {
              snapshots.delete(snapshotKey(orgId, branch));
              snapshots.delete(snapshotKey(orgId, "triggers"));
            }),
          ),
        ),
      ),
    ),
    recover: Effect.fn("Memory.recover")((orgId) =>
      withWriterLock(
        orgId,
        locked(
          orgId,
          Effect.gen(function* () {
            importedOrgs.delete(orgId);
            snapshots.delete(snapshotKey(orgId, mainBranch));
            snapshots.delete(snapshotKey(orgId, "triggers"));
            yield* importLegacyCheckoutIfEmpty(orgId);
            yield* rebuildIndex(orgId);
          }),
        ),
      ),
    ),
    checkoutPaths: pathsFor,
    prepareWakeup: Effect.fn("Memory.prepareWakeupLocked")((orgId, wakeupId, view, turn) =>
      locked(orgId, prepareWakeup(orgId, wakeupId, view, turn)),
    ),
    chatCheckout: Effect.fn("Memory.chatCheckoutLocked")((orgId, lead, chat, options) =>
      locked(orgId, chatCheckout(orgId, lead, chat, options)),
    ),
    readPromptSnapshot: Effect.fn("Memory.readPromptSnapshot")((orgId, _expectedHead, view) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const snapshot = yield* load(orgId, false, view);
          const mainSnapshot =
            snapshot.branch === mainBranch ? snapshot : yield* load(orgId, false, undefined);
          const now = yield* Clock.currentTimeMillis;
          const reads = yield* cache.lastReads(orgId).pipe(Effect.orElseSucceed(() => ({})));
          const ownerTimeZone = yield* cache.ownerTimeZone(orgId);
          const index =
            snapshot.index ??
            buildIndex(
              yield* withRuns(
                orgId,
                snapshot.items.map(({ head }) => head),
              ).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.orElseSucceed(() => snapshot.items.map(({ head }) => head)),
              ),
              reads,
              now,
              ownerTimeZone,
            );
          const pinnedPrefix = yield* io(
            orgId,
            "promptSnapshot",
            store.promptSnapshot(orgId, new Set([KIN_SCOPE_COMPANY])),
          );
          const rawRules = mainSnapshot.files.get("rules.md") ?? "";
          const rules =
            pinnedPrefix === ""
              ? rawRules
              : rawRules.trim() === ""
                ? pinnedPrefix
                : `${rawRules.trimEnd()}\n\n${pinnedPrefix}`;
          return {
            rules,
            index,
            items: snapshot.items.map(({ head }) => head),
            bodies: new Map(snapshot.items.map(({ head, body }) => [head.path, body])),
          };
        }),
      ),
    ),
    standingChange: Effect.fn("Memory.standingChange")((orgId, _head) =>
      locked(
        orgId,
        Effect.gen(function* () {
          yield* importLegacyCheckoutIfEmpty(orgId);
          const versions = yield* io(
            orgId,
            "standingChange",
            store.history(
              { orgId, scopeId: KIN_SCOPE_COMPANY, path: "rules.md" },
              new Set([KIN_SCOPE_COMPANY]),
            ),
          );
          const latest = versions.at(-1);
          return latest === undefined ? undefined : { at: latest.at };
        }),
      ),
    ),
    readIndex: Effect.fn("Memory.readIndex")((orgId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const snapshot = yield* load(orgId, false);
          if (snapshot.index !== undefined) return snapshot.index;
          return yield* rebuildIndex(orgId);
        }),
      ),
    ),
    readRules: Effect.fn("Memory.readRules")((orgId) => locked(orgId, readFile(orgId, "rules.md"))),
    readRulesBook: Effect.fn("Memory.readRulesBook")((orgId, _head) =>
      locked(
        orgId,
        Effect.gen(function* () {
          yield* importLegacyCheckoutIfEmpty(orgId);
          const admitted = new Set<KinScopeId>([KIN_SCOPE_COMPANY]);
          const text = yield* io(
            orgId,
            "readRulesBook",
            store.read({ orgId, scopeId: KIN_SCOPE_COMPANY, path: "rules.md" }, admitted),
          );
          const versions = yield* io(
            orgId,
            "readRulesBook",
            store.history({ orgId, scopeId: KIN_SCOPE_COMPANY, path: "rules.md" }, admitted),
          );
          const latest = versions.at(-1);
          const now = yield* Clock.currentTimeMillis;
          return {
            present: text !== undefined,
            book: {
              text: text ?? "",
              revision: latest?.sha256 ?? null,
              changedAt:
                latest === undefined ? null : DateTime.formatIso(DateTime.makeUnsafe(latest.at)),
              changedBy: latest?.byKind ?? null,
              lastSyncedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
            },
          };
        }),
      ),
    ),
    items: Effect.fn("Memory.items")((orgId, view) =>
      locked(orgId, load(orgId, false, view).pipe(Effect.map((snapshot) => snapshot.items))),
    ),
    snapshotItems: Effect.fn("Memory.snapshotItems")((orgId) =>
      Effect.sync(() => snapshots.get(snapshotKey(orgId, mainBranch))?.items),
    ),
    query: Effect.fn("Memory.queryLocked")((orgId, q, view) =>
      locked(orgId, query(orgId, q, view)),
    ),
    readItem: Effect.fn("Memory.readItemLocked")((orgId, id, view, admit) =>
      locked(orgId, readItem(orgId, id, true, view, admit)),
    ),
    readItemQuietly: Effect.fn("Memory.readItemQuietly")((orgId, id, view) =>
      locked(orgId, readItem(orgId, id, false, view)),
    ),
    rebuildIndex: Effect.fn("Memory.rebuildIndexLocked")((orgId) =>
      locked(orgId, rebuildIndex(orgId).pipe(Effect.asVoid)),
    ),
    rebuildCache: Effect.fn("Memory.rebuildCache")((orgId) =>
      locked(orgId, load(orgId, true).pipe(Effect.asVoid)),
    ),
  });
});

export const layer = Layer.effect(Memory, make).pipe(Layer.provide(MemoryCache.layer));
