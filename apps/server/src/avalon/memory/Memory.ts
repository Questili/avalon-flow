import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  type AvalonMemoryItemId,
  MemoryItemHead,
  type MemoryItemKind,
} from "@t3tools/contracts/avalonLead";
import type { AvalonMemoryRules } from "@t3tools/contracts/avalonMemory";
import {
  AVALON_SCOPE_COMPANY,
  type AvalonScopeId,
  avalonProjectScopeId,
} from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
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
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { memoryReader } from "../connections/privateTurn.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import { sha256Hex, shortHash } from "../shortHash.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { withRuns } from "../triggers/deferralRuns.ts";
import {
  OUTSIDE_INDEX_ID_PREFIX,
  buildIndex,
  indexBuiltBefore,
  indexIsStale,
  outsideIndexRef,
} from "./buildIndex.ts";
import {
  memoryDateMillis as dateMillis,
  openBy,
  parseFrontMatter,
  reviewOverdueBy,
} from "./frontMatter.ts";
import { forgottenAmong } from "./forgotten.ts";
import {
  discoverLegacyGitBranches,
  readLegacyGitCommitFiles,
  readLegacyPlainDirectoryFiles,
} from "./legacyGitImport.ts";
import {
  type FolderHandle,
  makeOwnerOnly,
  openFolderBeneath,
  openParentFolder,
} from "./folderHandle.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import { leadOwner, readableFiles } from "./quoteAccess.ts";
import * as SecretScan from "./secretScan.ts";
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
  readonly lead: AvalonAgentId;
  readonly wakeup?: string | undefined;
  readonly latest?: true;
};
export type MemoryView = LeadView | "triggers";
const SHADOW_BRANCH_PREFIX = "kin/shadow/";
export const shadowBranch = (agentId: string) => `${SHADOW_BRANCH_PREFIX}${agentId}`;

/** Maps an Avalon memory branch name (`main`, `kin/shadow/<agent>`, `dream/<date>`) to its `AvalonScopeId`. */
export const scopeForBranch = (branch: string, defaultBranch = "main"): AvalonScopeId => {
  if (branch === defaultBranch || branch === "main") return AVALON_SCOPE_COMPANY;
  if (branch.startsWith(SHADOW_BRANCH_PREFIX)) {
    return avalonProjectScopeId(
      AvalonRecordId.make(`shadow:${branch.slice(SHADOW_BRANCH_PREFIX.length)}`),
    );
  }
  if (branch.startsWith("dream/")) {
    return avalonProjectScopeId(AvalonRecordId.make(`dream:${branch.slice("dream/".length)}`));
  }
  return avalonProjectScopeId(AvalonRecordId.make(`branch:${branch.replace(/\s+/g, "_")}`));
};

const EMPTY_MEMORY_HEAD = sha256Hex(STORED_ID.emptyMemory);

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

/**
 * Computes a branch's current head directly from `avalon_memory_slots` inside an open SQL transaction,
 * without reading blobs or acquiring Memory's per-org lock.
 */
export const computeBranchHeadInTx = Effect.fn("Memory.computeBranchHeadInTx")(
  function* (sql: SqlClient.SqlClient, orgId: AvalonOrgId, scopeId: AvalonScopeId) {
    const baseRows = yield* sql<{ path: string; sha256: string }>`SELECT path, sha256
      FROM avalon_memory_slots WHERE org_id = ${orgId} AND scope_id = ${AVALON_SCOPE_COMPANY}`;
    const slots = new Map<string, { readonly sha256: string }>();
    for (const row of baseRows) slots.set(row.path, { sha256: row.sha256 });
    if (scopeId !== AVALON_SCOPE_COMPANY) {
      const overlayRows = yield* sql<{ path: string; sha256: string }>`SELECT path, sha256
        FROM avalon_memory_slots WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
      for (const row of overlayRows) slots.set(row.path, { sha256: row.sha256 });
    }
    return computeScopeHead(slots);
  },
  (effect, _sql, orgId) =>
    effect.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.computeBranchHeadInTx")),
      Effect.mapError((cause) => new MemoryError({ orgId, operation: "computeBranchHead", cause })),
    ),
);

/** Unlocked SQL helper for advancing `avalon_memory_heads` inside an existing SQL transaction. */
export const recordBranchHeadInTx = Effect.fn("Memory.recordBranchHeadInTx")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  branch: string,
  previous: string,
  head: string,
) {
  const [existing] = yield* sql<{ head: string }>`SELECT head FROM avalon_memory_heads
    WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
    Effect.mapError(toPersistenceSqlError("Memory.recordRead")),
    Effect.mapError((cause) => new MemoryError({ orgId, operation: "record", cause })),
  );
  if (existing !== undefined && existing.head !== previous) {
    return yield* new MemorySyncConflict({
      orgId,
      operation: "record",
      reason: `Head for ${branch} moved from ${previous} to ${existing.head}`,
    });
  }
  yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
    VALUES (${orgId}, ${branch}, ${head})
    ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`.pipe(
    Effect.mapError(toPersistenceSqlError("Memory.recordWrite")),
    Effect.mapError((cause) => new MemoryError({ orgId, operation: "record", cause })),
  );
});

/** Unlocked SQL helper for recording the standing-rules author inside an existing SQL transaction. */
export const writeRulesAuthorInTx = Effect.fn("Memory.writeRulesAuthorInTx")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  author: string,
) {
  yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
    VALUES (${orgId}, ${RULES_AUTHOR_BRANCH}, ${author})
    ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`.pipe(
    Effect.mapError(toPersistenceSqlError("Memory.rulesAuthor")),
    Effect.mapError((cause) => new MemoryError({ orgId, operation: "rulesAuthor", cause })),
  );
});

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
      orgId: AvalonOrgId;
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
      restartOf?: AvalonAgentId;
      restartWakeupId?: string;
    }) => Effect.Effect<void>;
    readonly writeEpisode?: WriteEpisode;
  }
>()("t3/avalon/memory/Memory/MemoryRecoveryHooks") {}

export interface MemorySyncSnapshot {
  readonly head: string;
  readonly items: ReadonlyArray<MemoryCache.MemoryItem>;
  readonly duplicateIds: ReadonlySet<string>;
}

/** Sees the `triggers` view on every load and owns its own once-per-head, retry and failure handling. */
export class MemorySyncHooks extends Context.Reference<{
  readonly syncItems: (orgId: AvalonOrgId, snapshot: MemorySyncSnapshot) => Effect.Effect<void>;
}>("t3/avalon/memory/Memory/MemorySyncHooks", {
  defaultValue: () => ({ syncItems: () => Effect.void }),
}) {}

export class Memory extends Context.Service<
  Memory,
  {
    readonly withWriterLock: <A, E>(
      orgId: AvalonOrgId,
      effect: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E>;
    readonly anchor: (
      orgId: AvalonOrgId,
      branch: string,
      initial?: string,
    ) => Effect.Effect<string, MemoryFailure>;
    /** Server-only; never register as an agent tool. */
    readonly record: (
      orgId: AvalonOrgId,
      branch: string,
      previous: string,
      head: string,
      meta?: {
        readonly at?: number;
        readonly subject?: string;
        readonly coding?: boolean;
        readonly paths?: ReadonlyArray<string>;
      },
    ) => Effect.Effect<void, MemoryFailure>;
    /**
     * Post-commit cache invalidation, commit-log update, and refresh notification after
     * `recordBranchHeadInTx` commits. Must be called outside any SQLite transaction.
     */
    readonly notifyRecorded?: (
      orgId: AvalonOrgId,
      branch: string,
      previous: string,
      head: string,
      meta?: {
        readonly at?: number;
        readonly subject?: string;
        readonly coding?: boolean;
        readonly paths?: ReadonlyArray<string>;
      },
    ) => Effect.Effect<void>;
    readonly forgetBranch?: (
      orgId: AvalonOrgId,
      branch: string,
    ) => Effect.Effect<void, MemoryFailure>;
    readonly recover: (orgId: AvalonOrgId) => Effect.Effect<void, MemoryFailure>;
    readonly checkoutPaths: (orgId: AvalonOrgId) => Effect.Effect<MemoryPaths, MemoryFailure>;
    /**
     * Loads the lead's view from `ScopedMemoryStore` and ensures its project root exists.
     * Only a turn with file tools resets that folder.
     */
    readonly prepareWakeup: (
      orgId: AvalonOrgId,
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
      orgId: AvalonOrgId,
      lead: AvalonAgentId,
      chat: string,
      options: { readonly reset: true; readonly outside?: true } | { readonly audienceKey: string },
    ) => Effect.Effect<string, MemoryFailure>;
    readonly changedItems?: (
      orgId: AvalonOrgId,
      from: string,
      to: string,
      options: { readonly limit: number; readonly excludeSubjects: ReadonlySet<string> },
    ) => Effect.Effect<
      { readonly items: ReadonlyArray<ChangedItem>; readonly overflow: number },
      MemoryFailure | MemoryChangeHeadInvalid
    >;
    readonly readPromptSnapshot: (
      orgId: AvalonOrgId,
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
      orgId: AvalonOrgId,
      head: string,
    ) => Effect.Effect<{ readonly at: number } | undefined, MemoryFailure>;
    readonly readIndex: (orgId: AvalonOrgId) => Effect.Effect<string, MemoryFailure>;
    readonly readRules: (orgId: AvalonOrgId) => Effect.Effect<string, MemoryFailure>;
    readonly readRulesBook: (
      orgId: AvalonOrgId,
      head: string,
    ) => Effect.Effect<
      {
        readonly book: AvalonMemoryRules;
        readonly present: boolean;
        readonly oversizedBytes?: number;
      },
      MemoryFailure
    >;
    readonly readItem: (
      orgId: AvalonOrgId,
      id: AvalonMemoryItemId,
      view?: MemoryView,
      admit?: (item: MemoryCache.MemoryItem) => boolean,
    ) => Effect.Effect<MemoryCache.MemoryItem, MemoryFailure | MemoryNotFound | MemoryDuplicateId>;
    readonly readItemQuietly: (
      orgId: AvalonOrgId,
      id: AvalonMemoryItemId,
      view?: MemoryView,
    ) => Effect.Effect<MemoryCache.MemoryItem, MemoryFailure | MemoryNotFound | MemoryDuplicateId>;
    readonly items: (
      orgId: AvalonOrgId,
      view?: MemoryView,
    ) => Effect.Effect<ReadonlyArray<MemoryCache.MemoryItem>, MemoryFailure>;
    /** Every item id on the main branch, private ones too: a new id must not reuse one. */
    readonly takenIds?: (orgId: AvalonOrgId) => Effect.Effect<ReadonlySet<string>, MemoryFailure>;
    readonly snapshotItems: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<ReadonlyArray<MemoryCache.MemoryItem> | undefined>;
    readonly query: (
      orgId: AvalonOrgId,
      query: MemoryQuery,
      view?: MemoryView,
    ) => Effect.Effect<
      ReadonlyArray<MemoryItemHead & { readonly duplicate: boolean }>,
      MemoryFailure
    >;
    readonly rebuildIndex: (orgId: AvalonOrgId) => Effect.Effect<void, MemoryFailure>;
    readonly rebuildCache: (
      orgId: AvalonOrgId,
      options?: { readonly forgetPins: true },
    ) => Effect.Effect<void, MemoryFailure>;
    /** Access to the underlying `ScopedMemoryStore` for writers and maintenance. */
    readonly store?: ScopedMemoryStore.ScopedMemoryStore["Service"];
  }
>()("t3/avalon/memory/Memory") {}

const decodeHead = Schema.decodeEffect(MemoryItemHead);

export const folders: ReadonlyArray<string> = ScopedMarkdownMemory.MEMORY_ITEM_FOLDERS;
export const maxBlobBytes = ScopedMarkdownMemory.LARGE_SLOT_CHARS;

interface Snapshot extends MemorySyncSnapshot {
  readonly branch: string;
  readonly files: ReadonlyMap<string, string>;
  readonly sha256s: ReadonlyMap<string, string>;
  readonly rulesPresent: boolean;
  /** The files an agent's view leaves out (`forgottenAmong`). */
  readonly forgotten: ReadonlyArray<string>;
  index?: string;
}

export const MIGRATED_MARKER_BRANCH = "__migrated_v1";
const RULES_AUTHOR_BRANCH = "__rules_author";
const COMMIT_LOG_CAP = 512;
const SNAPSHOT_HEAD_CAP = 32;
const HEX_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

interface CommitRecord {
  readonly previous: string;
  readonly head: string;
  readonly at: number;
  readonly subject: string;
  readonly coding: boolean;
  readonly paths: ReadonlyArray<string>;
}

const make = Effect.gen(function* () {
  const startedAt = yield* Clock.currentTimeMillis;
  const config = yield* MemoryConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const syncHooks = yield* MemorySyncHooks;
  const refresh = yield* AvalonRefreshObserver;
  const scanner = yield* SecretScan.AvalonSecretScan.pipe(Effect.provide(SecretScan.layer));
  const mainBranch = config.defaultBranch ?? "main";

  const providedStore = yield* Effect.serviceOption(ScopedMemoryStore.ScopedMemoryStore);
  let store: ScopedMemoryStore.ScopedMemoryStore["Service"];
  if (Option.isSome(providedStore)) store = providedStore.value;
  else {
    const blobs = BlobStore.layer(path.join(config.baseDirectory, "blobs"));
    const fallbackLayer = ScopedMemoryStore.layer.pipe(
      Layer.provide(ScopedMarkdownMemory.layer),
      Layer.provide(blobs),
      Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
    );
    const built = yield* Layer.build(fallbackLayer);
    store = Context.get(built, ScopedMemoryStore.ScopedMemoryStore);
  }

  const locks = new Map<AvalonOrgId, Semaphore.Semaphore>();
  const writerLocks = new Map<AvalonOrgId, Semaphore.Semaphore>();
  const lockIn = (map: Map<AvalonOrgId, Semaphore.Semaphore>) => {
    const get = (orgId: AvalonOrgId) => {
      const existing = map.get(orgId);
      if (existing) return existing;
      const created = Semaphore.makeUnsafe(1);
      map.set(orgId, created);
      return created;
    };
    return <A, E>(orgId: AvalonOrgId, effect: Effect.Effect<A, E>) =>
      get(orgId).withPermits(1)(effect);
  };
  const locked = lockIn(locks);
  const withWriterLock = lockIn(writerLocks);

  const snapshots = new Map<string, Snapshot>();
  const snapshotsByHead = new Map<string, Map<string, Snapshot>>();
  const slotsByHead = new Map<
    string,
    Map<string, ReadonlyMap<string, ScopedMemoryStore.MemorySlotContent>>
  >();
  const commitLogs = new Map<string, Map<string, CommitRecord>>();
  const shadowCombinedHeads = new Map<string, string>();
  const importedOrgs = new Set<AvalonOrgId>();
  const setAside = new Set<string>();
  const snapshotKey = (orgId: AvalonOrgId, branch: string) => `${orgId}\0${branch}`;

  const rememberHeadSlots = (
    orgId: AvalonOrgId,
    branch: string,
    head: string,
    slots: ReadonlyMap<string, ScopedMemoryStore.MemorySlotContent>,
  ) => {
    const k = snapshotKey(orgId, branch);
    let map = slotsByHead.get(k);
    if (map === undefined) {
      map = new Map();
      slotsByHead.set(k, map);
    }
    map.delete(head);
    map.set(head, new Map(slots));
    while (map.size > SNAPSHOT_HEAD_CAP) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
      else break;
    }
  };

  const rememberHeadSnapshot = (orgId: AvalonOrgId, branch: string, snapshot: Snapshot) => {
    const k = snapshotKey(orgId, branch);
    let map = snapshotsByHead.get(k);
    if (map === undefined) {
      map = new Map();
      snapshotsByHead.set(k, map);
    }
    map.delete(snapshot.head);
    map.set(snapshot.head, snapshot);
    while (map.size > SNAPSHOT_HEAD_CAP) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
      else break;
    }
  };

  const recordCommitLog = (orgId: AvalonOrgId, branch: string, entry: CommitRecord) => {
    const k = snapshotKey(orgId, branch);
    let log = commitLogs.get(k);
    if (log === undefined) {
      log = new Map();
      commitLogs.set(k, log);
    }
    log.delete(entry.head);
    log.set(entry.head, entry);
    while (log.size > COMMIT_LOG_CAP) {
      const oldest = log.keys().next().value;
      if (oldest !== undefined) log.delete(oldest);
      else break;
    }
  };

  const openFolder: (folder: string, parent: FolderHandle) => Effect.Effect<void> = Effect.fn(
    "Memory.openFolder",
  )(
    function* (folder: string, parent: FolderHandle) {
      const handle = yield* openFolderBeneath(parent, path.basename(folder));
      yield* makeOwnerOnly(handle);
      for (const entry of yield* fs.readDirectory(folder)) {
        const info = yield* fs.lstat(path.join(folder, entry)).pipe(Effect.option);
        if (Option.exists(info, ({ type }) => type === "Directory"))
          yield* openFolder(path.join(folder, entry), handle);
      }
    },
    (effect) => Effect.ignore(Effect.scoped(effect)),
  );

  const removeFolder = Effect.fn("Memory.removeFolder")(function* (target: string) {
    yield* fs
      .remove(target, { recursive: true, force: true })
      .pipe(
        Effect.catch(() =>
          Effect.scoped(
            openParentFolder(target).pipe(Effect.flatMap((parent) => openFolder(target, parent))),
          ).pipe(
            Effect.ignore,
            Effect.andThen(fs.remove(target, { recursive: true, force: true })),
          ),
        ),
      );
  });

  const discardFolder = Effect.fn("Memory.discardFolder")(
    function* (orgId: AvalonOrgId, folder: string) {
      const exists = yield* fs.lstat(folder).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (!exists) return;
      if (
        yield* removeFolder(folder).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      )
        return;
      let aside = folder;
      if (!path.basename(folder).startsWith("memory.aside-")) {
        aside = yield* fs.makeTempDirectory({
          directory: path.dirname(folder),
          prefix: "memory.aside-",
        });
        yield* fs.rename(folder, aside);
      }
      if (setAside.has(aside)) return;
      setAside.add(aside);
      yield* Effect.logWarning("Avalon memory set aside a folder it could not remove", { orgId });
    },
    Effect.orElseSucceed(() => undefined),
  );

  const fail = (orgId: AvalonOrgId, operation: string) => (cause: unknown) =>
    new MemoryError({ orgId, operation, cause });

  const io = <A, E>(orgId: AvalonOrgId, operation: string, effect: Effect.Effect<A, E>) =>
    effect.pipe(Effect.mapError(fail(orgId, operation)));

  const pathsFor = (orgId: AvalonOrgId): Effect.Effect<MemoryPaths, MemoryFailure> => {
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

  const retireCheckouts = Effect.fn("Memory.retireCheckouts")(function* (
    orgId: AvalonOrgId,
    paths: MemoryPaths,
  ) {
    // Include retired leads. Chat workspaces share the prefix but are not disposable memory mirrors.
    const leads = yield* io(
      orgId,
      "legacyReadCheckouts",
      sql<{
        agentId: AvalonAgentId;
      }>`SELECT agent_id AS "agentId" FROM avalon_agents WHERE org_id = ${orgId} AND role = 'lead'`,
    );
    for (const { agentId } of leads) {
      const folder = readDirFor(paths, { lead: agentId });
      if (!/-c[0-9a-f]{16}$/i.test(folder)) yield* discardFolder(orgId, folder);
    }
    yield* discardFolder(orgId, paths.writer);
    yield* discardFolder(orgId, paths.read);
  });

  const leadLevel = (orgId: AvalonOrgId, lead: AvalonAgentId) =>
    AvalonLevels.effectiveLevel({ orgId, agentId: lead }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(fail(orgId, "leadLevel")),
    );

  const liveLeads = (orgId: AvalonOrgId) =>
    sql<{ agentId: AvalonAgentId }>`SELECT agent_id AS "agentId" FROM avalon_agents
      WHERE org_id = ${orgId} AND role = 'lead' AND retired_at IS NULL
      ORDER BY agent_id`.pipe(
      Effect.map((rows) => rows.map((row) => row.agentId)),
      Effect.mapError(fail(orgId, "liveLeads")),
    );

  const branchFor = Effect.fn("Memory.branchFor")(function* (orgId: AvalonOrgId, view?: LeadView) {
    if (view === undefined) return mainBranch;
    const level =
      view.wakeup === undefined
        ? yield* leadLevel(orgId, view.lead)
        : yield* AvalonLevels.wakeupLevel({
            orgId,
            agentId: view.lead,
            wakeupId: view.wakeup,
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(fail(orgId, "wakeupLevel")),
          );
    return level === "L0" ? shadowBranch(view.lead) : mainBranch;
  });

  /**
   * Crash-safe, atomic live-host upgrade helper: imports a legacy on-disk git repository
   * (`<baseDirectory>/<org>/memory`, including `--no-checkout` plumbing commits on `main` and all
   * `kin/shadow/*` branches) into `ScopedMemoryStore` in a single SQLite transaction, marks
   * completion durably in `avalon_memory_heads` (`__migrated_v1`), and retires the legacy folders.
   */
  const importLegacyCheckoutIfEmpty = Effect.fn("Memory.importLegacyCheckoutIfEmpty")(function* (
    orgId: AvalonOrgId,
  ) {
    if (importedOrgs.has(orgId)) return;
    // A missing organization must wait for setup. An existing one with no heads can import.
    const rows = yield* sql<
      { branch: string; head: string } | { branch: null; head: null }
    >`SELECT h.branch, h.head FROM avalon_orgs o
      LEFT JOIN avalon_memory_heads h ON h.org_id = o.org_id
        AND (h.branch IN (${MIGRATED_MARKER_BRANCH}, ${mainBranch}) OR h.branch GLOB ${SHADOW_BRANCH_PREFIX + "*"})
      WHERE o.org_id = ${orgId}`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.importReadHeads")),
      Effect.mapError(fail(orgId, "importReadHeads")),
    );
    if (rows.length === 0) return;
    const heads = rows.filter((row) => row.branch !== null);
    const anchoredHeads = new Map(heads.map((row) => [row.branch, row.head]));
    const paths = yield* pathsFor(orgId);
    if (anchoredHeads.has(MIGRATED_MARKER_BRANCH)) {
      yield* retireCheckouts(orgId, paths);
      importedOrgs.add(orgId);
      return;
    }

    const isDirectory = Effect.fn("Memory.legacyDirectory")(function* (folder: string) {
      const info = yield* fs
        .lstat(folder)
        .pipe(
          Effect.catch((error) =>
            error.reason._tag === "NotFound"
              ? Effect.undefined
              : Effect.fail(fail(orgId, "importDirectory")(error)),
          ),
        );
      if (!info) return false;
      if (info.type !== "Directory")
        return yield* new MemoryCheckoutInvalid({
          orgId,
          operation: "importDirectory",
          path: folder,
          reason: "Expected a legacy memory directory",
        });
      return true;
    });
    const hasWriterDir = yield* isDirectory(paths.writer);
    const hasReadDir = yield* isDirectory(paths.read);
    const isGitRepo = hasWriterDir && (yield* isDirectory(path.join(paths.writer, ".git")));
    if (!isGitRepo && anchoredHeads.size > 0) {
      // Fresh SQLite hosts have no import marker. Their 64-hex heads can lag slot commits
      // after an interruption or a company advance. A Git import commits slots and marker together.
      if (
        heads.some(({ head }) => head.length !== 64 || !HEX_SHA.test(head)) ||
        (heads.some(({ head }) => head !== EMPTY_MEMORY_HEAD) &&
          !(yield* io(orgId, "importCheckSlots", store.hasAnySlots(orgId))))
      ) {
        return yield* new MemoryCheckoutInvalid({
          orgId,
          operation: "importDirectory",
          path: paths.writer,
          reason: "Restore the anchored legacy memory repository before retrying the import",
        });
      }
      importedOrgs.add(orgId);
      return;
    }
    if (!hasWriterDir && !hasReadDir) {
      importedOrgs.add(orgId);
      return;
    }

    const branchFiles = new Map<string, ReadonlyMap<string, string>>();
    if (isGitRepo) {
      const discovered = yield* discoverLegacyGitBranches(
        paths.writer,
        mainBranch,
        anchoredHeads,
      ).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.mapError(fail(orgId, "importDiscoverBranches")),
      );
      for (const [branch, commitSha] of discovered) {
        const files = yield* readLegacyGitCommitFiles(
          paths.writer,
          commitSha,
          maxBlobBytes,
          branch === mainBranch ? undefined : discovered.get(mainBranch),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.mapError(fail(orgId, "importReadGitFiles")),
        );
        branchFiles.set(branch, files);
      }
    } else {
      const sourceDir = hasWriterDir ? paths.writer : paths.read;
      const plainFiles = yield* readLegacyPlainDirectoryFiles(sourceDir, maxBlobBytes).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.mapError(fail(orgId, "importReadPlainFiles")),
      );
      for (const [rel, content] of plainFiles) {
        if (ScopedMarkdownMemory.isMemoryItemPath(rel)) {
          yield* io(orgId, "importParseItem", parseFrontMatter(orgId, rel, content));
        }
      }
      if (plainFiles.size > 0) {
        const findings = yield* scanner
          .scan({
            files: [...plainFiles].map(([rel, content]) => ({
              path: rel,
              content: Buffer.from(content, "utf8"),
            })),
          })
          .pipe(Effect.mapError(fail(orgId, "importSecretScan")));
        if (findings.length > 0)
          return yield* new MemoryCheckoutInvalid({
            orgId,
            operation: "importSecretScan",
            reason: "Remove secrets from legacy memory before retrying the import",
          });
      }
      if (plainFiles.size > 0) branchFiles.set(mainBranch, plainFiles);
    }

    const orderedBranches = [...branchFiles.entries()].toSorted(([a], [b]) =>
      a === mainBranch ? -1 : b === mainBranch ? 1 : a < b ? -1 : a > b ? 1 : 0,
    );
    const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
    const batchItems: Array<ScopedMemoryStore.MemoryBatchWriteItem> = [];
    for (const [branch, files] of orderedBranches) {
      const scopeId = scopeForBranch(branch, mainBranch);
      admitted.add(scopeId);
      for (const [rel, content] of files) {
        batchItems.push({
          slot: { orgId, scopeId, path: rel },
          content,
          by: "system",
        });
      }
    }

    const { results: importedResults } = yield* store
      .writeBatch(batchItems, {
        admitted,
        afterWritesInTx: Effect.fn("Memory.importAfterWritesInTx")(function* () {
          for (const [branch] of orderedBranches) {
            const scopeId = scopeForBranch(branch, mainBranch);
            const head = yield* computeBranchHeadInTx(sql, orgId, scopeId);
            yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
              VALUES (${orgId}, ${branch}, ${head})
              ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`;
          }
          yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
            VALUES (${orgId}, ${MIGRATED_MARKER_BRANCH}, 'done')
            ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`;
        }),
      })
      .pipe(Effect.mapError(fail(orgId, "importLegacyTransaction")));
    const imported = importedResults.length;

    if (imported > 0) {
      yield* Effect.logInfo(
        "Avalon imported legacy on-disk memory checkout into ScopedMemoryStore",
        {
          orgId,
          imported,
          branches: orderedBranches.length,
        },
      );
    }

    // Retire legacy on-disk checkouts after durable commit so old unscrubbed quotes do not linger.
    yield* retireCheckouts(orgId, paths);
    importedOrgs.add(orgId);
  });

  const readScopeFiles = Effect.fn("Memory.readScopeFiles")(function* (
    orgId: AvalonOrgId,
    scopeId: AvalonScopeId,
  ) {
    const admitted = new Set<AvalonScopeId>([scopeId]);
    return yield* io(orgId, "readScope", store.readScope(orgId, scopeId, admitted));
  });

  const forgottenIn = <Head extends MemoryItemHead>(
    orgId: AvalonOrgId,
    heads: ReadonlyArray<Head>,
  ) =>
    forgottenAmong(orgId, heads).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("Memory.forgotten")),
      Effect.mapError(fail(orgId, "forgotten")),
    );
  /** Every item's head but what a person forgot, for an index agents read. */
  const indexed = (orgId: AvalonOrgId, items: ReadonlyArray<MemoryCache.MemoryItem>) => {
    const heads = items.map(({ head }) => head);
    return forgottenIn(orgId, heads).pipe(
      Effect.map((gone) => heads.filter((head) => !gone.has(head))),
    );
  };

  const parseItems = Effect.fn("Memory.parseItems")(function* (
    orgId: AvalonOrgId,
    files: ReadonlyMap<string, string>,
    view?: LeadView,
    everyone = false,
    /** Files forgotten in the company's own copy, whatever this view's copy says. */
    hidden: ReadonlySet<string> = new Set(),
  ) {
    const items: Array<MemoryCache.MemoryItem> = [];
    const seen = new Set<string>();
    const duplicateIds = new Set<string>();
    const effectiveFiles = new Map(files);
    if (view !== undefined) {
      const owner = yield* leadOwner(orgId, view.lead).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("Memory.leadOwner")),
        Effect.mapError(fail(orgId, "quoteFilter")),
      );
      const stripped = yield* readableFiles(
        orgId,
        owner,
        [...effectiveFiles.entries()].map(([file, text]) => ({ path: file, text })),
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("Memory.readableFiles")),
        Effect.mapError(fail(orgId, "quoteFilter")),
      );
      for (const [file, text] of stripped) effectiveFiles.set(file, text);
    }
    // Whose private items this view may hold (`private_to`), worked out only once one turns up.
    let reader: string | null | undefined;
    const readerOf = Effect.fnUntraced(function* () {
      if (reader !== undefined) return reader;
      reader =
        view?.wakeup === undefined
          ? null
          : yield* memoryReader({ orgId, agentId: view.lead, wakeupId: view.wakeup }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.orElseSucceed(() => null),
            );
      return reader;
    });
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
      if (!everyone && head.private_to !== undefined && head.private_to !== (yield* readerOf()))
        continue;
      if (seen.has(head.id)) duplicateIds.add(head.id);
      seen.add(head.id);
      items.push({ head, body: parsed.success.body });
    }
    if (view === undefined) return { items, duplicateIds, forgotten: [] };
    const gone = yield* forgottenIn(
      orgId,
      items.map(({ head }) => head),
    );
    const isGone = ({ head }: MemoryCache.MemoryItem) => gone.has(head) || hidden.has(head.path);
    return {
      items: items.filter((item) => !isGone(item)),
      duplicateIds,
      forgotten: items.flatMap((item) => (isGone(item) ? [item.head.path] : [])),
    };
  });

  const buildSnapshotFromSlots = Effect.fn("Memory.buildSnapshotFromSlots")(function* (
    orgId: AvalonOrgId,
    branch: string,
    slots: ReadonlyMap<string, ScopedMemoryStore.MemorySlotContent>,
    view?: LeadView,
    hidden?: ReadonlySet<string>,
  ) {
    const files = new Map<string, string>();
    const sha256s = new Map<string, string>();
    for (const [file, entry] of slots) {
      files.set(file, entry.content);
      sha256s.set(file, entry.sha256);
    }
    const { items, duplicateIds, forgotten } = yield* parseItems(orgId, files, view, false, hidden);
    const head = computeScopeHead(slots);
    const snapshot: Snapshot = {
      forgotten,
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
    orgId: AvalonOrgId,
  ) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const baseSlots = new Map(yield* readScopeFiles(orgId, AVALON_SCOPE_COMPANY));
    const leads = yield* liveLeads(orgId);
    // Raising a lead changes its read view, not pending deferrals. First lead by id wins clashes.
    const claimed = new Set<string>();
    for (const agentId of leads) {
      const shadowSlots = yield* readScopeFiles(orgId, scopeForBranch(shadowBranch(agentId)));
      for (const [file, entry] of shadowSlots) {
        if (claimed.has(file)) continue;
        claimed.add(file);
        baseSlots.set(file, entry);
      }
    }
    const snapshot = yield* buildSnapshotFromSlots(orgId, "triggers", baseSlots);
    // The hook owns successful-head deduplication and the bounded retry of failed syncs.
    yield* syncHooks.syncItems(orgId, snapshot);
    return snapshot;
  });

  const load = Effect.fn("Memory.load")(function* (
    orgId: AvalonOrgId,
    force = false,
    view?: MemoryView,
  ): Effect.fn.Return<Snapshot, MemoryFailure> {
    if (view === "triggers") return yield* loadTriggersSnapshot(orgId);
    yield* importLegacyCheckoutIfEmpty(orgId);
    const branch = yield* branchFor(orgId, view);
    const key = snapshotKey(orgId, branch);
    const scopeId = scopeForBranch(branch, mainBranch);
    const baseSlots = new Map(yield* readScopeFiles(orgId, AVALON_SCOPE_COMPANY));
    let hidden: ReadonlySet<string> | undefined;
    if (scopeId !== AVALON_SCOPE_COMPANY) {
      const company = new Map([...baseSlots].map(([file, entry]) => [file, entry.content]));
      const { items } = yield* parseItems(orgId, company, undefined, true);
      const gone = yield* forgottenIn(
        orgId,
        items.map(({ head }) => head),
      );
      hidden = new Set([...gone].map(({ path: file }) => file));
      const overlay = yield* readScopeFiles(orgId, scopeId);
      for (const [file, entry] of overlay) baseSlots.set(file, entry);
    }
    const head = computeScopeHead(baseSlots);
    const cached = snapshots.get(key);
    // Lead views filter quotes dynamically against live `avalon_messages`, so never serve stale quotes.
    if (!force && view === undefined && cached !== undefined && cached.head === head) {
      return cached;
    }
    const snapshot = yield* buildSnapshotFromSlots(orgId, branch, baseSlots, view, hidden);
    rememberHeadSlots(orgId, branch, head, baseSlots);
    // Anchor in-memory combined-head tracking on first read so prepareWakeup heads chain cleanly
    // across main and shadow writes without mutating persisted avalon_memory_heads (which undo checks).
    if (branch.startsWith(SHADOW_BRANCH_PREFIX) && !shadowCombinedHeads.has(key)) {
      shadowCombinedHeads.set(key, head);
    }
    if (view === undefined) {
      snapshots.set(key, snapshot);
      rememberHeadSnapshot(orgId, branch, snapshot);
    }
    if (branch === mainBranch && view === undefined) {
      const triggersSnapshot = yield* loadTriggersSnapshot(orgId);
      void triggersSnapshot;
    }
    return snapshot;
  });

  const anchor = Effect.fn("Memory.anchor")(function* (
    orgId: AvalonOrgId,
    branch: string,
    initial?: string,
  ) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const [row] = yield* sql<{ head: string }>`SELECT head FROM avalon_memory_heads
      WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.anchor")),
      Effect.mapError(fail(orgId, "anchor")),
    );
    if (row !== undefined) return row.head;
    const scopeId = scopeForBranch(branch, mainBranch);
    const baseSlots = new Map(yield* readScopeFiles(orgId, AVALON_SCOPE_COMPANY));
    if (scopeId !== AVALON_SCOPE_COMPANY) {
      const overlay = yield* readScopeFiles(orgId, scopeId);
      for (const [file, entry] of overlay) baseSlots.set(file, entry);
    }
    const head = initial ?? computeScopeHead(baseSlots);
    yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
      VALUES (${orgId}, ${branch}, ${head})
      ON CONFLICT (org_id, branch) DO NOTHING`.pipe(
      Effect.mapError(toPersistenceSqlError("Memory.anchorInsert")),
      Effect.mapError(fail(orgId, "anchor")),
    );
    snapshots.delete(snapshotKey(orgId, mainBranch));
    return head;
  });

  /**
   * Every L0 shadow branch's combined head is `main ∪ shadow`. When `main` advances, advance
   * each in-memory tracked shadow branch's combined head and commit log so `prepareWakeup` heads
   * stay valid for `changedItems` across both `main` and shadow writes without mutating persisted
   * `avalon_memory_heads` (which owner undo uses to detect subsequent shadow commits after restart).
   */
  const propagateMainAdvance = Effect.fn("Memory.propagateMainAdvance")(function* (
    orgId: AvalonOrgId,
    entry: CommitRecord,
  ) {
    const prefix = `${orgId}\0${SHADOW_BRANCH_PREFIX}`;
    const tracked: Array<{
      readonly key: string;
      readonly branch: string;
      readonly previous: string;
    }> = [];
    for (const [key, previous] of shadowCombinedHeads) {
      if (key.startsWith(prefix)) {
        tracked.push({ key, branch: key.slice(orgId.length + 1), previous });
      }
    }
    if (tracked.length === 0) return;
    yield* Effect.gen(function* () {
      const mainRows = yield* sql<{ path: string; sha256: string }>`SELECT path, sha256
        FROM avalon_memory_slots
        WHERE org_id = ${orgId} AND scope_id = ${AVALON_SCOPE_COMPANY}`;
      const mainSlots = new Map<string, { readonly sha256: string }>();
      for (const row of mainRows) mainSlots.set(row.path, { sha256: row.sha256 });
      for (const { key, branch, previous } of tracked) {
        const shadowScope = scopeForBranch(branch, mainBranch);
        const overlayRows = yield* sql<{ path: string; sha256: string }>`SELECT path, sha256
          FROM avalon_memory_slots
          WHERE org_id = ${orgId} AND scope_id = ${shadowScope}`;
        const overlayPaths = new Set<string>();
        const combined = new Map(mainSlots);
        for (const row of overlayRows) {
          overlayPaths.add(row.path);
          combined.set(row.path, { sha256: row.sha256 });
        }
        const nextShadowHead = computeScopeHead(combined);
        if (nextShadowHead !== previous) {
          shadowCombinedHeads.set(key, nextShadowHead);
          recordCommitLog(orgId, branch, {
            ...entry,
            previous,
            head: nextShadowHead,
            paths: entry.paths.filter((file) => !overlayPaths.has(file)),
          });
        }
        snapshots.delete(key);
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not advance shadow commit logs after main commit", {
          orgId,
          cause,
        }),
      ),
    );
  });

  const notifyRecordedUnlocked = Effect.fn("Memory.notifyRecordedUnlocked")(function* (
    orgId: AvalonOrgId,
    branch: string,
    previous: string,
    head: string,
    meta?: {
      readonly at?: number;
      readonly subject?: string;
      readonly coding?: boolean;
      readonly paths?: ReadonlyArray<string>;
    },
  ) {
    const key = snapshotKey(orgId, branch);
    const isShadow = branch.startsWith(SHADOW_BRANCH_PREFIX);
    const linkPrevious = isShadow ? (shadowCombinedHeads.get(key) ?? previous) : previous;
    if (head !== linkPrevious) {
      const at = meta?.at ?? (yield* Clock.currentTimeMillis);
      const entry: CommitRecord = {
        previous: linkPrevious,
        head,
        at,
        subject: meta?.subject ?? "",
        coding: meta?.coding ?? false,
        paths: meta?.paths ?? [],
      };
      recordCommitLog(orgId, branch, entry);
      if (branch === mainBranch) {
        yield* propagateMainAdvance(orgId, entry);
      }
    }
    if (isShadow) {
      shadowCombinedHeads.set(key, head);
    }
    snapshots.delete(key);
    yield* refresh.touch(orgId, "memory");
  });

  const record = Effect.fn("Memory.record")(function* (
    orgId: AvalonOrgId,
    branch: string,
    previous: string,
    head: string,
    meta?: {
      readonly at?: number;
      readonly subject?: string;
      readonly coding?: boolean;
      readonly paths?: ReadonlyArray<string>;
    },
  ) {
    yield* recordBranchHeadInTx(sql, orgId, branch, previous, head);
    yield* notifyRecordedUnlocked(orgId, branch, previous, head, meta);
  });

  const rebuildIndex = Effect.fn("Memory.rebuildIndex")(function* (
    orgId: AvalonOrgId,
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
    const bodies = new Map(snapshot.items.map(({ head, body }) => [head.path, body]));
    const known = yield* indexed(orgId, snapshot.items);
    const heads = (yield* withRuns(orgId, known).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed(() => known),
    )).map((head) => {
      const body = bodies.get(head.path);
      return body === undefined ? head : { ...head, body };
    });
    const nextIndex = buildIndex(heads, reads, now, ownerTimeZone);
    snapshot.index = nextIndex;
    if (snapshot.branch === mainBranch) {
      const { extra } = yield* io(
        orgId,
        "rebuildIndex",
        store.writeBatch(
          [
            {
              slot: { orgId, scopeId: AVALON_SCOPE_COMPANY, path: "INDEX.md" },
              content: nextIndex,
              by: "system",
            },
          ],
          {
            admitted: new Set([AVALON_SCOPE_COMPANY]),
            afterWritesInTx: Effect.fn("Memory.rebuildIndexAfterWritesInTx")(function* () {
              const [existing] = yield* sql<{ head: string }>`SELECT head FROM avalon_memory_heads
                WHERE org_id = ${orgId} AND branch = ${mainBranch}`;
              const previousHead = existing?.head ?? snapshot.head;
              const nextHead = yield* computeBranchHeadInTx(sql, orgId, AVALON_SCOPE_COMPANY);
              if (nextHead !== previousHead) {
                yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
                  VALUES (${orgId}, ${mainBranch}, ${nextHead})
                  ON CONFLICT (org_id, branch) DO UPDATE SET head = excluded.head`;
              }
              return { previousHead, nextHead };
            }),
          },
        ),
      );
      if (extra.nextHead !== extra.previousHead) {
        const entry: CommitRecord = {
          previous: extra.previousHead,
          head: extra.nextHead,
          at: now,
          subject: "avalon: rebuild index",
          coding: false,
          paths: ["INDEX.md"],
        };
        recordCommitLog(orgId, mainBranch, entry);
        yield* propagateMainAdvance(orgId, entry);
        snapshots.delete(snapshotKey(orgId, mainBranch));
      }
    }
    return nextIndex;
  });

  const query = Effect.fn("Memory.query")(function* (
    orgId: AvalonOrgId,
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
    orgId: AvalonOrgId,
    id: AvalonMemoryItemId,
    recordRead: boolean,
    view?: MemoryView,
    admit?: (item: MemoryCache.MemoryItem) => boolean,
  ) {
    const { items } = yield* load(orgId, false, view);
    const matches = items.filter(
      (item) =>
        (item.head.id === id ||
          (recordRead &&
            (item.head.path === id ||
              (id.startsWith(OUTSIDE_INDEX_ID_PREFIX) && outsideIndexRef(item.head.id) === id)))) &&
        (admit?.(item) ?? true),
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
    orgId: AvalonOrgId,
    _wakeupId?: string,
    view?: LeadView,
    turn?: { readonly scope: Scope.Scope; readonly files: boolean },
  ) {
    const snapshot = yield* load(orgId, false, view);
    const paths = yield* pathsFor(orgId);
    const readTarget = readDirFor(paths, view);
    // Check-ins and shared turns also need the project root, but must not erase a running turn's files.
    if (view !== undefined || turn?.files === true) {
      if (turn?.files === true) yield* discardFolder(orgId, readTarget);
      yield* io(orgId, "prepareWakeup", fs.makeDirectory(readTarget, { recursive: true }));
    }
    const now = yield* Clock.currentTimeMillis;
    const ownerTimeZone = yield* cache.ownerTimeZone(orgId);
    if (
      snapshot.index === undefined ||
      indexIsStale(snapshot.index, now) ||
      indexBuiltBefore(snapshot.index, startedAt)
    ) {
      const reads = yield* cache.lastReads(orgId).pipe(Effect.orElseSucceed(() => ({})));
      const bodies = new Map(snapshot.items.map(({ head, body }) => [head.path, body]));
      const known = yield* indexed(orgId, snapshot.items);
      const heads = (yield* withRuns(orgId, known).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => known),
      )).map((head) => {
        const body = bodies.get(head.path);
        return body === undefined ? head : { ...head, body };
      });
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
    orgId: AvalonOrgId,
    lead: AvalonAgentId,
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
      yield* discardFolder(orgId, folder);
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

  const readFile = Effect.fn("Memory.readFile")(function* (orgId: AvalonOrgId, file: string) {
    yield* importLegacyCheckoutIfEmpty(orgId);
    const content = yield* io(
      orgId,
      "readFile",
      store.read(
        { orgId, scopeId: AVALON_SCOPE_COMPANY, path: file },
        new Set([AVALON_SCOPE_COMPANY]),
      ),
    );
    return content ?? "";
  });

  return Memory.of({
    store,
    withWriterLock,
    anchor: Effect.fn("Memory.anchorLocked")((orgId, branch, initial) =>
      locked(orgId, anchor(orgId, branch, initial)),
    ),
    record: Effect.fn("Memory.recordLocked")((orgId, branch, previous, head, meta) =>
      locked(orgId, record(orgId, branch, previous, head, meta)),
    ),
    notifyRecorded: Effect.fn("Memory.notifyRecorded")((orgId, branch, previous, head, meta) =>
      locked(orgId, notifyRecordedUnlocked(orgId, branch, previous, head, meta)),
    ),
    forgetBranch: Effect.fn("Memory.forgetBranch")((orgId, branch) =>
      locked(
        orgId,
        sql`DELETE FROM avalon_memory_heads WHERE org_id = ${orgId} AND branch = ${branch}`.pipe(
          Effect.mapError(toPersistenceSqlError("Memory.forgetBranch")),
          Effect.mapError(fail(orgId, "forgetBranch")),
          Effect.andThen(
            Effect.sync(() => {
              const key = snapshotKey(orgId, branch);
              snapshots.delete(key);
              snapshotsByHead.delete(key);
              slotsByHead.delete(key);
              commitLogs.delete(key);
              shadowCombinedHeads.delete(key);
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
    changedItems: Effect.fn("Memory.changedItems")((orgId, from, to, options) =>
      locked(
        orgId,
        Effect.gen(function* () {
          if (!HEX_SHA.test(from) || !HEX_SHA.test(to)) {
            return yield* new MemoryChangeHeadInvalid({ orgId });
          }
          if (from === to) return { items: [], overflow: 0 };
          const orgPrefix = `${orgId}\0`;
          const candidateBranches: Array<string> = [mainBranch];
          for (const key of commitLogs.keys()) {
            if (!key.startsWith(orgPrefix)) continue;
            const branch = key.slice(orgPrefix.length);
            if (branch !== mainBranch) candidateBranches.push(branch);
          }
          const mainLog = commitLogs.get(snapshotKey(orgId, mainBranch));
          let matchedBranch: string | undefined;
          let chain: Array<CommitRecord> | undefined;
          for (const branch of candidateBranches) {
            const log = commitLogs.get(snapshotKey(orgId, branch));
            if (log === undefined || !log.has(to)) continue;
            const walk: Array<CommitRecord> = [];
            const visited = new Set<string>();
            let cursor = to;
            let reached = false;
            while (cursor !== from) {
              if (visited.has(cursor)) break;
              visited.add(cursor);
              const entry =
                log.get(cursor) ?? (branch !== mainBranch ? mainLog?.get(cursor) : undefined);
              if (entry === undefined) break;
              walk.push(entry);
              cursor = entry.previous;
              if (cursor === from) {
                reached = true;
                break;
              }
            }
            if (reached) {
              matchedBranch = branch;
              chain = walk;
              break;
            }
          }
          if (matchedBranch === undefined || chain === undefined) {
            return yield* new MemoryChangeHeadInvalid({ orgId });
          }
          let snapshot: Snapshot;
          if (matchedBranch === mainBranch) {
            snapshot = yield* load(orgId, false);
          } else {
            const scopeId = scopeForBranch(matchedBranch, mainBranch);
            const baseSlots = new Map(yield* readScopeFiles(orgId, AVALON_SCOPE_COMPANY));
            if (scopeId !== AVALON_SCOPE_COMPANY) {
              const overlay = yield* readScopeFiles(orgId, scopeId);
              for (const [file, entry] of overlay) baseSlots.set(file, entry);
            }
            snapshot = yield* buildSnapshotFromSlots(orgId, matchedBranch, baseSlots);
          }
          const gone = yield* forgottenIn(
            orgId,
            snapshot.items.map(({ head }) => head),
          );
          const headsByPath = new Map(
            snapshot.items.flatMap(({ head }) =>
              gone.has(head) ? [] : [[head.path, head] as const],
            ),
          );
          const seen = new Set<string>();
          const items: Array<ChangedItem> = [];
          let overflow = 0;
          for (const commit of chain) {
            if (options.excludeSubjects.has(commit.subject)) continue;
            for (const file of commit.paths) {
              if (!ScopedMarkdownMemory.isMemoryItemPath(file)) continue;
              if (seen.has(file)) continue;
              seen.add(file);
              if (items.length < options.limit) {
                const head = headsByPath.get(file);
                items.push({
                  path: file,
                  at: commit.at,
                  subject: commit.subject,
                  coding: commit.coding,
                  ...(head === undefined ? {} : { head }),
                });
              } else {
                overflow += 1;
              }
            }
          }
          return { items, overflow };
        }),
      ),
    ),
    readPromptSnapshot: Effect.fn("Memory.readPromptSnapshot")(
      (orgId, expectedHead, view, rulesHead) =>
        locked(
          orgId,
          Effect.gen(function* () {
            const current = yield* load(orgId, false, view);
            let snapshot = current;
            if (current.head !== expectedHead) {
              if (view === undefined) {
                const cachedPinned = snapshotsByHead
                  .get(snapshotKey(orgId, current.branch))
                  ?.get(expectedHead);
                if (cachedPinned !== undefined) {
                  snapshot = cachedPinned;
                } else {
                  const pinnedSlots = slotsByHead
                    .get(snapshotKey(orgId, current.branch))
                    ?.get(expectedHead);
                  if (pinnedSlots !== undefined) {
                    snapshot = yield* buildSnapshotFromSlots(orgId, current.branch, pinnedSlots);
                  }
                }
              } else {
                const pinnedSlots = slotsByHead
                  .get(snapshotKey(orgId, current.branch))
                  ?.get(expectedHead);
                if (pinnedSlots !== undefined) {
                  snapshot = yield* buildSnapshotFromSlots(
                    orgId,
                    current.branch,
                    pinnedSlots,
                    view,
                  );
                }
              }
            }
            const mainCurrent =
              current.branch === mainBranch ? current : yield* load(orgId, false, undefined);
            let standing = mainCurrent;
            if (rulesHead !== undefined && rulesHead !== mainCurrent.head) {
              const cachedStanding = snapshotsByHead
                .get(snapshotKey(orgId, mainBranch))
                ?.get(rulesHead);
              if (cachedStanding !== undefined) {
                standing = cachedStanding;
              } else {
                const standingSlots = slotsByHead
                  .get(snapshotKey(orgId, mainBranch))
                  ?.get(rulesHead);
                if (standingSlots !== undefined) {
                  standing = yield* buildSnapshotFromSlots(orgId, mainBranch, standingSlots);
                }
              }
            }
            // Forgotten since this turn's memory was pinned counts too.
            const gone = new Set([...snapshot.forgotten, ...current.forgotten]);
            const known = snapshot.items.filter(({ head }) => !gone.has(head.path));
            const heads = known.map(({ head }) => head);
            const items = yield* withRuns(orgId, heads).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(
                (cause) => new MemoryError({ orgId, operation: "promptSnapshot", cause }),
              ),
            );
            const bodies = new Map(known.map(({ head, body }) => [head.path, body]));
            const runsChanged = items.some((head, at) => head !== heads[at]);
            // An index kept from before still lists what was forgotten since.
            const kept = snapshot.index ?? snapshot.files.get("INDEX.md") ?? "";
            const isStale =
              indexBuiltBefore(kept, startedAt) ||
              [...gone].some((file) => kept.includes(`(${file})`));
            const index =
              runsChanged || isStale
                ? buildIndex(
                    items.map((head) => {
                      const body = bodies.get(head.path);
                      return body === undefined ? head : { ...head, body };
                    }),
                    yield* cache
                      .lastReads(orgId)
                      .pipe(Effect.orElseSucceed(() => Object.fromEntries<number>([]))),
                    yield* Clock.currentTimeMillis,
                    yield* cache.ownerTimeZone(orgId),
                  )
                : kept;
            // Owner standing rules stay strictly separate from agent-writable pinned memory slots.
            const rules = standing.files.get("rules.md") ?? "";
            return {
              rules,
              index,
              items,
              bodies,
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
              { orgId, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" },
              new Set([AVALON_SCOPE_COMPANY]),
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
          if (snapshot.index !== undefined && !indexBuiltBefore(snapshot.index, startedAt))
            return snapshot.index;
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
          const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
          const text = yield* io(
            orgId,
            "readRulesBook",
            store.read({ orgId, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" }, admitted),
          );
          const versions = yield* io(
            orgId,
            "readRulesBook",
            store.history({ orgId, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" }, admitted),
          );
          const latest = versions.at(-1);
          const [authorRow] = yield* sql<{ head: string }>`SELECT head FROM avalon_memory_heads
            WHERE org_id = ${orgId} AND branch = ${RULES_AUTHOR_BRANCH} LIMIT 1`.pipe(
            Effect.mapError(toPersistenceSqlError("Memory.readRulesAuthor")),
            Effect.mapError(fail(orgId, "readRulesBook")),
          );
          const now = yield* Clock.currentTimeMillis;
          return {
            present: text !== undefined,
            book: {
              text: text ?? "",
              revision: latest?.sha256 ?? null,
              changedAt:
                latest === undefined ? null : DateTime.formatIso(DateTime.makeUnsafe(latest.at)),
              changedBy: authorRow?.head ?? null,
              lastSyncedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
            },
          };
        }),
      ),
    ),
    items: Effect.fn("Memory.items")((orgId, view) =>
      locked(orgId, load(orgId, false, view).pipe(Effect.map((snapshot) => snapshot.items))),
    ),
    takenIds: Effect.fn("Memory.takenIds")((orgId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const slots = yield* readScopeFiles(orgId, AVALON_SCOPE_COMPANY);
          const files = new Map([...slots].map(([file, entry]) => [file, entry.content] as const));
          const { items } = yield* parseItems(orgId, files, undefined, true);
          // A slot erased when its person left still holds its path, so its id stays taken.
          const paths = [...files.keys()].flatMap((file) => /([^/]+)\.md$/.exec(file)?.[1] ?? []);
          return new Set([...items.map((item) => item.head.id), ...paths]);
        }),
      ),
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
    rebuildCache: Effect.fn("Memory.rebuildCache")((orgId, options) =>
      locked(
        orgId,
        Effect.gen(function* () {
          if (options?.forgetPins) {
            const prefix = snapshotKey(orgId, "");
            for (const cache of [snapshots, snapshotsByHead, slotsByHead]) {
              for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
            }
          }
          yield* load(orgId, true);
        }),
      ),
    ),
  });
});

export const layer = Layer.effect(Memory, make).pipe(Layer.provide(MemoryCache.layer));
