import {
  AVALON_SCOPE_COMPANY,
  AvalonChatError,
  AvalonMemoryRulesChanged,
  type AvalonMemoryRulesPairAgain,
  AvalonMemoryRulesTooLarge,
  type AvalonMemoryRules,
  type AvalonMemorySaveRulesInput,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonMemoryItemId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonScopeId,
  type MemoryItemFrontMatter,
  type MemoryItemHead,
  type MemoryTrust,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { stringify } from "yaml";

import { toPersistenceSqlError, type PersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sha256Hex } from "../shortHash.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import { ScopedMemoryStore } from "../storage/ScopedMemoryStore.ts";
import { asPersonWaits } from "../triggers/deferralGithub.ts";
import { buildIndex } from "./buildIndex.ts";
import { changedKeys, endedBy, MemoryItemError, parseFrontMatter } from "./frontMatter.ts";
import { journalEntry, MemoryJournalError, type JournalContext } from "./journal.ts";
import { quoteMatches } from "./keeping.ts";
import { avalonShapeFailure } from "./lint.ts";
import {
  computeBranchHeadInTx,
  computeScopeHead,
  maxBlobBytes,
  Memory,
  MemoryCheckoutInvalid,
  MemoryConfigError,
  MemoryDuplicateId,
  MemoryError,
  MemoryNotFound,
  MemoryQueryDecodeError,
  MemoryRecoveryHooks,
  MemorySyncConflict,
  recordBranchHeadInTx,
  scopeForBranch,
  shadowBranch,
  writeRulesAuthorInTx,
} from "./Memory.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import { presentChatSources, quotedChatSource, withoutQuote } from "./quoteAccess.ts";
import { AvalonSecretScan, AvalonSecretScanError } from "./secretScan.ts";
import { recordOutsideLabels as persistOutsideLabels, retireLabels } from "./sensitivity.ts";
import { observeMemoryWrite, type MemoryWriteOperation } from "./writeFailure.ts";

export const RESTART_JOURNAL_LINE =
  "Avalon Flow restarted during this turn; what was noted before the restart may not have been saved.";
const FINISHED_KEPT = 1_000;
const RESTART_OWNER_NOTICE =
  "Avalon Flow restarted while an agent was working, so something it said it saved may not have been kept. If it matters, tell it again.";

export interface WakeupContext extends JournalContext {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly level: "L0" | "L1" | "L2" | "L3";
  readonly stagedReceipts?: boolean;
  readonly sources: ReadonlyMap<
    string,
    {
      readonly saidBy: string;
      readonly trust: MemoryTrust;
      readonly source: string;
      /** A message's own words, which a new item's `quote` must be taken from. */
      readonly text?: string | undefined;
    } & (
      | { readonly kind?: undefined }
      | {
          readonly kind: "owner_check";
          readonly itemId: string;
          readonly action: "keep" | "update" | "drop";
        }
    )
  >;
}

export class MemoryWriterAuthority extends Context.Service<
  MemoryWriterAuthority,
  {
    readonly resolve: (
      orgId: AvalonOrgId,
      wakeupId: string,
    ) => Effect.Effect<WakeupContext, MemoryWriteRejected | PersistenceSqlError>;
  }
>()("t3/avalon/memory/MemoryWriter/MemoryWriterAuthority") {}

export class MemoryWriteRejected extends Schema.TaggedError<MemoryWriteRejected>()(
  "MemoryWriteRejected",
  {
    reason: Schema.String,
  },
) {}

export class MemoryConflict extends Schema.TaggedError<MemoryConflict>()("MemoryConflict", {
  existingId: Schema.String,
  shared: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String }))),
}) {}

export class MemorySecretBlocked extends Schema.TaggedError<MemorySecretBlocked>()(
  "MemorySecretBlocked",
  {
    orgId: Schema.String,
    findings: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        ruleId: Schema.String,
        line: Schema.Number,
        pathHit: Schema.optional(Schema.Boolean),
        itemPath: Schema.optional(Schema.String),
      }),
    ),
  },
) {}

export type WriterNotice = {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
  readonly error:
    | MemoryCheckoutInvalid
    | MemorySyncConflict
    | MemorySecretBlocked
    | AvalonSecretScanError;
};

export class MemoryWriterHooks extends Context.Service<
  MemoryWriterHooks,
  {
    readonly notify: (notice: WriterNotice) => Effect.Effect<void>;
  }
>()("t3/avalon/memory/MemoryWriter/MemoryWriterHooks") {}

export interface MemoryUndo {
  readonly agentId: AvalonAgentId;
  readonly itemId: AvalonMemoryItemId;
  readonly path: string;
  readonly branch: string;
  readonly base: string;
  readonly commit: string;
  readonly codingAgent?: {
    readonly personId: AvalonPersonId;
    readonly admit: (item: MemoryCache.MemoryItem) => Effect.Effect<void, AvalonChatError>;
  };
}

export type MemoryUndoResult =
  | { readonly _tag: "undone"; readonly commit: string }
  | { readonly _tag: "stale" };

export interface AvalonDecision {
  readonly itemId: AvalonMemoryItemId;
  readonly title: string;
  readonly body: string;
  readonly saidBy: string;
  readonly trust: MemoryTrust;
  readonly source: string;
  readonly chat: AvalonChatId;
  readonly link: string;
  readonly outsideSource?: string;
}

export interface MemoryChange {
  readonly path: string;
  readonly content: string;
  readonly sourceEventId?: string;
  readonly createOnly?: true;
  readonly supersedes?: string;
  readonly label?: "keep" | "share";
  readonly outsideSource?: string | null;
}

type Failure =
  | PersistenceSqlError
  | MemoryJournalError
  | MemoryConfigError
  | MemoryQueryDecodeError
  | MemoryNotFound
  | MemoryDuplicateId
  | MemoryError
  | MemoryCheckoutInvalid
  | MemorySyncConflict
  | MemoryWriteRejected
  | MemoryConflict
  | MemoryItemError
  | AvalonSecretScanError
  | MemorySecretBlocked;

export class MemoryWriter extends Context.Service<
  MemoryWriter,
  {
    readonly stage: (
      orgId: AvalonOrgId,
      wakeupId: string,
      change: MemoryChange,
    ) => Effect.Effect<void, Failure>;
    readonly stagedDeferral: (
      orgId: AvalonOrgId,
      wakeupId: string,
      itemId: AvalonMemoryItemId,
    ) => Effect.Effect<MemoryCache.MemoryItem | undefined, Failure>;
    readonly dropStagedDeferral: (
      orgId: AvalonOrgId,
      wakeupId: string,
      itemId: AvalonMemoryItemId,
    ) => Effect.Effect<void, Failure>;
    readonly appendJournal: (
      orgId: AvalonOrgId,
      wakeupId: string,
      lines: ReadonlyArray<string>,
    ) => Effect.Effect<void, Failure>;
    readonly staged: (orgId: AvalonOrgId, wakeupId: string) => Effect.Effect<boolean, Failure>;
    readonly discard: (orgId: AvalonOrgId, wakeupId: string) => Effect.Effect<void, Failure>;
    readonly commitWakeup: (
      orgId: AvalonOrgId,
      wakeupId: string,
      outcome: "completed" | "failed",
    ) => Effect.Effect<{ commit: string; conflicts?: ReadonlyArray<string> }, Failure>;
    readonly readRulesBook: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonMemoryRules, Failure | AvalonMemoryRulesTooLarge>;
    readonly saveRulesBook: (
      input: AvalonMemorySaveRulesInput,
      authenticate: Effect.Effect<string, AvalonChatError | AvalonMemoryRulesPairAgain>,
    ) => Effect.Effect<
      AvalonMemoryRules,
      | Failure
      | AvalonChatError
      | AvalonMemoryRulesChanged
      | AvalonMemoryRulesPairAgain
      | AvalonMemoryRulesTooLarge
    >;
    readonly dreamBase: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<{ head: string; files: ReadonlyMap<string, Buffer> }, Failure>;
    readonly commitDream: (
      orgId: AvalonOrgId,
      input: {
        readonly branch: string;
        readonly base: string;
        readonly files: ReadonlyMap<string, string>;
        readonly message: string;
      },
    ) => Effect.Effect<{ commit: string }, Failure>;
    readonly deleteDreamBranch: (
      orgId: AvalonOrgId,
      branch: string,
    ) => Effect.Effect<void, Failure>;
    readonly landDream: (
      orgId: AvalonOrgId,
      input: {
        readonly base: string;
        readonly files: ReadonlyMap<string, string>;
        readonly message: string;
        readonly landed: (commit: string) => Effect.Effect<void, Failure>;
      },
    ) => Effect.Effect<{ commit: string }, Failure>;
    readonly undoChange: (
      orgId: AvalonOrgId,
      input: MemoryUndo,
    ) => Effect.Effect<MemoryUndoResult, Failure | AvalonChatError>;
    readonly relabel: (
      orgId: AvalonOrgId,
      input: {
        readonly itemId: AvalonMemoryItemId;
        readonly sensitive: boolean;
        readonly person: AvalonPersonId;
      },
    ) => Effect.Effect<{ readonly head: MemoryItemHead }, Failure>;
    readonly retire: (
      orgId: AvalonOrgId,
      input: { readonly itemId: AvalonMemoryItemId; readonly by: "owner" },
    ) => Effect.Effect<{ readonly retired: boolean }, Failure>;
    readonly restore: (
      orgId: AvalonOrgId,
      input: { readonly itemId: AvalonMemoryItemId },
    ) => Effect.Effect<{ readonly restored: boolean }, Failure>;
    readonly recordDecision: (
      orgId: AvalonOrgId,
      input: AvalonDecision,
    ) => Effect.Effect<{ readonly recorded: boolean }, Failure>;
    readonly reconcileSharing: (orgId: AvalonOrgId) => Effect.Effect<void, Failure>;
    readonly stripQuotes: (orgId: AvalonOrgId) => Effect.Effect<void, Failure>;
  }
>()("t3/avalon/memory/MemoryWriter") {}

const dreamBranch = /^dream\/\d{4}-\d{2}-\d{2}$/;
const folders = ScopedMarkdownMemory.MEMORY_ITEM_FOLDERS;
const render = (fields: object, body: string) => `---\n${stringify(fields)}---\n${body}`;

interface SessionState {
  readonly files: Map<string, string>;
  readonly lines: Array<string>;
  readonly changes: Map<
    string,
    {
      readonly change: MemoryChange;
      readonly title: string;
      readonly branch: string;
      readonly versions: Map<string, string | undefined>;
    }
  >;
  readonly supersessions: Map<string, string>;
}

const make = Effect.gen(function* () {
  const memory = yield* Memory;
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const recovery = yield* MemoryRecoveryHooks;
  const authority = yield* MemoryWriterAuthority;
  const hooks = yield* MemoryWriterHooks;
  const scanner = yield* AvalonSecretScan;
  const config = yield* MemoryConfig;
  const cache = yield* MemoryCache.MemoryCache;
  const mainBranch = config.defaultBranch ?? "main";
  const providedStore = yield* Effect.serviceOption(ScopedMemoryStore);
  const store = memory.store ?? Option.getOrUndefined(providedStore);
  const requireStore = (orgId: AvalonOrgId, operation: string) =>
    store === undefined
      ? Effect.fail(new MemoryError({ orgId, operation, reason: "ScopedMemoryStore unavailable" }))
      : Effect.succeed(store);

  const endSharing = (orgId: AvalonOrgId, itemIds: ReadonlyArray<string>) =>
    retireLabels(orgId, itemIds).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
      Effect.mapError(toPersistenceSqlError("MemoryWriter.endSharing")),
    );

  const recordOutsideLabels = (
    orgId: AvalonOrgId,
    items: ReadonlyArray<{
      readonly itemId: string;
      readonly outsideSource: string | null | undefined;
      readonly supersedes?: string;
    }>,
  ) =>
    persistOutsideLabels(orgId, items).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
      Effect.mapError(toPersistenceSqlError("MemoryWriter.recordOutsideLabels")),
    );

  const sessions = new Map<string, SessionState>();
  const finished = new Set<string>();
  const reconciledHeads = new Map<AvalonOrgId, string>();
  const dreamBaseShas = new Map<string, ReadonlyMap<string, string>>();
  const undoRecords = new Map<
    string,
    { readonly writtenSha: string; readonly baseSha: string | null }
  >();
  const UNDO_RECORDS_CAP = 2_000;
  const recordUndoSlot = (
    orgId: AvalonOrgId,
    branch: string,
    commit: string,
    file: string,
    entry: { readonly writtenSha: string; readonly baseSha: string | null },
  ) => {
    const key = `${orgId}\0${branch}\0${commit}\0${file}`;
    undoRecords.delete(key);
    undoRecords.set(key, entry);
    while (undoRecords.size > UNDO_RECORDS_CAP) {
      const oldest = undoRecords.keys().next().value;
      if (oldest !== undefined) undoRecords.delete(oldest);
      else break;
    }
  };
  const branchForScope = (scopeId: AvalonScopeId): string | undefined => {
    if (scopeId === AVALON_SCOPE_COMPANY) return mainBranch;
    if (scopeId.startsWith("project:shadow:")) {
      return shadowBranch(scopeId.slice("project:shadow:".length));
    }
    if (scopeId.startsWith("project:dream:")) {
      return `dream/${scopeId.slice("project:dream:".length)}`;
    }
    return undefined;
  };
  const serverStartedAt = yield* Clock.currentTimeMillis;
  const restartNotified = new Set<string>();
  const sessionKey = (orgId: AvalonOrgId, wakeupId: string) => `${orgId}\0${wakeupId}`;

  const lostOnRestart = Effect.fn("MemoryWriter.lostOnRestart")(function* (
    orgId: AvalonOrgId,
    wakeupId: string,
    ctx: WakeupContext,
    state: SessionState,
  ) {
    if (state.files.size + state.lines.length > 0) return false;
    const [wakeup] = yield* sql<{ startedAt: number }>`SELECT started_at AS "startedAt"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`.pipe(
      Effect.mapError(toPersistenceSqlError("MemoryWriter.lostOnRestart")),
    );
    if (wakeup === undefined || wakeup.startedAt >= serverStartedAt) return false;
    const [call] = yield* sql<{ callKey: string }>`SELECT call_key AS "callKey"
      FROM avalon_lead_tool_calls
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
        AND call_key NOT LIKE 'schedule:%'
        AND call_key NOT LIKE 'github-review:%'
        AND call_key NOT LIKE 'setup:%'
        AND call_key NOT LIKE ${`${STORED_ID.relay}%`}
      LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("MemoryWriter.lostOnRestartCalls")));
    if (call === undefined) return false;
    const key = sessionKey(orgId, wakeupId);
    if (!restartNotified.has(key)) {
      restartNotified.add(key);
      const branch = ctx.level === "L0" ? shadowBranch(ctx.agentId) : mainBranch;
      yield* recovery.notify({
        orgId,
        branch,
        reason: `Wake-up ${wakeupId} may have lost on restart`,
        owner: RESTART_OWNER_NOTICE,
        restartOf: ctx.agentId,
        restartWakeupId: wakeupId,
      });
    }
    return true;
  });
  const rememberFinished = (key: string) => {
    finished.add(key);
    if (finished.size > FINISHED_KEPT) {
      const oldest = finished.values().next().value;
      if (oldest !== undefined) finished.delete(oldest);
    }
  };

  const failStore = (orgId: AvalonOrgId, operation: string) => (cause: unknown) =>
    new MemoryError({ orgId, operation, cause });

  const locked = <A, E>(orgId: AvalonOrgId, effect: Effect.Effect<A, E>) =>
    memory.withWriterLock(orgId, effect);

  const observedWrite = <A, E>(
    orgId: AvalonOrgId,
    operation: MemoryWriteOperation,
    effect: Effect.Effect<A, E>,
  ) => observeMemoryWrite(recovery.writeEpisode, orgId, operation, locked(orgId, effect));

  const report = <A, E extends Failure>(
    orgId: AvalonOrgId,
    wakeupId: string,
    effect: Effect.Effect<A, E>,
  ) =>
    effect.pipe(
      Effect.tapError((error) =>
        error._tag === "MemoryCheckoutInvalid" ||
        error._tag === "MemorySyncConflict" ||
        error._tag === "MemorySecretBlocked" ||
        error._tag === "AvalonSecretScanError"
          ? hooks.notify({ orgId, wakeupId, error })
          : Effect.void,
      ),
    );

  const session = Effect.fn("MemoryWriter.session")(function* (
    orgId: AvalonOrgId,
    wakeupId: string,
  ) {
    const ctx = yield* authority.resolve(orgId, wakeupId);
    const key = sessionKey(orgId, wakeupId);
    let state = sessions.get(key);
    if (!state) {
      state = { files: new Map(), lines: [], changes: new Map(), supersessions: new Map() };
      sessions.set(key, state);
    }
    return { ctx, state };
  });

  const safePath = (orgId: AvalonOrgId, filePath: string, allowJournal = false) => {
    if (!ScopedMarkdownMemory.isAllowedMemoryPath(filePath))
      return Effect.fail(
        new MemoryWriteRejected({ reason: `Unsupported memory path: ${filePath}` }),
      );
    if (!allowJournal && filePath.startsWith("journal/"))
      return Effect.fail(
        new MemoryWriteRejected({ reason: "Use appendJournal for journal additions" }),
      );
    if (filePath !== "INDEX.md" && !filePath.startsWith("journal/") && filePath !== "rules.md") {
      const shape = avalonShapeFailure(filePath);
      if (shape !== undefined) return Effect.fail(new MemoryWriteRejected({ reason: shape }));
    }
    return Effect.void;
  };

  const readBranchSlotLayers = Effect.fn("MemoryWriter.readBranchSlotLayers")(function* (
    orgId: AvalonOrgId,
    branch: string,
  ) {
    yield* memory.anchor(orgId, mainBranch);
    const s = yield* requireStore(orgId, "readScope");
    const scopeId = scopeForBranch(branch, mainBranch);
    const main = new Map(
      yield* s
        .readScope(orgId, AVALON_SCOPE_COMPANY, new Set([AVALON_SCOPE_COMPANY]))
        .pipe(Effect.mapError(failStore(orgId, "readScope"))),
    );
    if (scopeId === AVALON_SCOPE_COMPANY) {
      return { combined: main, main, own: main };
    }
    const own = new Map(
      yield* s
        .readScope(orgId, scopeId, new Set([scopeId]))
        .pipe(Effect.mapError(failStore(orgId, "readScope"))),
    );
    const combined = new Map(main);
    for (const [file, entry] of own) combined.set(file, entry);
    return { combined, main, own };
  });

  const readBranchSlots = Effect.fn("MemoryWriter.readBranchSlots")(function* (
    orgId: AvalonOrgId,
    branch: string,
  ) {
    return (yield* readBranchSlotLayers(orgId, branch)).combined;
  });

  const indexFor = Effect.fn("MemoryWriter.indexFor")(function* (
    orgId: AvalonOrgId,
    combined: ReadonlyMap<string, string>,
  ) {
    const heads = [];
    for (const [file, text] of combined) {
      if (!folders.some((folder) => file.startsWith(`${folder}/`))) continue;
      const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.result);
      // The stored index is for no one reader, so an item private to one person isn't in it.
      if (parsed._tag === "Success" && parsed.success.frontMatter.private_to === undefined)
        heads.push({
          ...parsed.success.frontMatter,
          orgId,
          path: file,
          body: parsed.success.body,
        });
    }
    const reads = yield* cache
      .lastReads(orgId)
      .pipe(Effect.mapError((cause) => new MemoryError({ orgId, operation: "index", cause })));
    const zone = yield* cache
      .ownerTimeZone(orgId)
      .pipe(Effect.mapError((cause) => new MemoryError({ orgId, operation: "index", cause })));
    return buildIndex(heads, reads, yield* Clock.currentTimeMillis, zone);
  });

  const writeFilesToScope = Effect.fn("MemoryWriter.writeFilesToScope")(function* (
    orgId: AvalonOrgId,
    branch: string,
    changes: ReadonlyMap<string, string>,
    by: "person" | "agent" | "system",
    options?: {
      readonly rebuildIndex?: boolean;
      readonly landed?: (commit: string) => Effect.Effect<void, Failure>;
      readonly expectedSha256s?: ReadonlyMap<string, string | null>;
      readonly expectedMainSha256s?: ReadonlyMap<string, string | null>;
      readonly subject?: string;
      readonly coding?: boolean;
      readonly rulesAuthor?: string;
    },
  ) {
    const scopeId = scopeForBranch(branch, mainBranch);
    const admitted = new Set<AvalonScopeId>([scopeId]);
    const previousHead = yield* memory.anchor(orgId, branch);
    const currentSlots = yield* readBranchSlots(orgId, branch);
    const toWrite = new Map<string, string>(changes);

    if (options?.rebuildIndex !== false) {
      const combined = new Map<string, string>();
      for (const [file, slot] of currentSlots) combined.set(file, slot.content);
      for (const [file, content] of toWrite) combined.set(file, content);
      toWrite.set("INDEX.md", yield* indexFor(orgId, combined));
    }

    const findings = yield* scanner.scan({
      orgId,
      files: [...toWrite].map(([file, content]) => ({ path: file, content: Buffer.from(content) })),
    });
    if (findings.length > 0) return yield* new MemorySecretBlocked({ orgId, findings });

    const s = yield* requireStore(orgId, "write");
    const batchItems = [...toWrite.entries()].map(([file, content]) => {
      const expectedSha256 = options?.expectedSha256s?.get(file);
      return {
        slot: { orgId, scopeId, path: file },
        content,
        by,
        ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
      };
    });

    const { results, extra: commit } = yield* s
      .writeBatch(batchItems, {
        admitted,
        afterWritesInTx: Effect.fn("MemoryWriter.afterWritesInTx")(function* () {
          if (options?.expectedMainSha256s !== undefined && scopeId !== AVALON_SCOPE_COMPANY) {
            for (const [file, expectedMainSha] of options.expectedMainSha256s) {
              const [row] = yield* sql<{ sha256: string }>`SELECT sha256 FROM avalon_memory_slots
                WHERE org_id = ${orgId} AND scope_id = ${AVALON_SCOPE_COMPANY} AND path = ${file}`.pipe(
                Effect.mapError(toPersistenceSqlError("MemoryWriter.checkMainSha")),
              );
              const actualMainSha = row?.sha256 ?? null;
              if (actualMainSha !== expectedMainSha) {
                return yield* new MemorySyncConflict({
                  orgId,
                  operation: "write",
                  reason: `Memory slot '${file}' on main changed since it was read.`,
                  path: file,
                });
              }
            }
          }

          if (options?.rulesAuthor !== undefined) {
            yield* writeRulesAuthorInTx(sql, orgId, options.rulesAuthor);
          }

          const nextCommit = yield* computeBranchHeadInTx(sql, orgId, scopeId);
          yield* recordBranchHeadInTx(sql, orgId, branch, previousHead, nextCommit);
          if (options?.landed !== undefined) {
            yield* options.landed(nextCommit);
          }
          return nextCommit;
        }),
      })
      .pipe(
        Effect.mapError((error): Failure => {
          if (error._tag === "MemorySlotConflict") {
            return new MemorySyncConflict({
              orgId,
              operation: "write",
              reason: error.message,
              path: error.path,
            });
          }
          if (
            error._tag === "MemoryError" ||
            error._tag === "MemoryCheckoutInvalid" ||
            error._tag === "MemoryConfigError" ||
            error._tag === "MemorySyncConflict" ||
            error._tag === "MemoryQueryDecodeError" ||
            error._tag === "MemoryNotFound" ||
            error._tag === "MemoryDuplicateId" ||
            error._tag === "MemoryItemError" ||
            error._tag === "MemoryWriteRejected" ||
            error._tag === "MemoryConflict" ||
            error._tag === "MemorySecretBlocked" ||
            error._tag === "AvalonSecretScanError" ||
            error._tag === "MemoryJournalError" ||
            error._tag === "PersistenceSqlError"
          ) {
            return error;
          }
          if (error._tag === "SqlError") {
            return toPersistenceSqlError("MemoryWriter.writeTx")(error);
          }
          return failStore(orgId, "write")(error);
        }),
      );

    if (memory.notifyRecorded !== undefined) {
      yield* memory.notifyRecorded(orgId, branch, previousHead, commit, {
        ...(options?.subject === undefined ? {} : { subject: options.subject }),
        ...(options?.coding === undefined ? {} : { coding: options.coding }),
        paths: [...changes.keys()],
      });
    }

    for (const { slot, result } of results) {
      recordUndoSlot(orgId, branch, commit, slot.path, {
        writtenSha: result.sha256,
        baseSha: result.previousSha256,
      });
    }

    yield* memory.rebuildCache(orgId).pipe(
      asPersonWaits,
      Effect.catch((error) =>
        Effect.logWarning("Could not refresh memory cache after write", {
          orgId,
          errorTag: error._tag,
        }),
      ),
    );
    return commit;
  });

  const stageChange = Effect.fn("MemoryWriter.stageChange")(function* (
    orgId: AvalonOrgId,
    wakeupId: string,
    ctx: WakeupContext,
    state: SessionState,
    change: MemoryChange,
  ) {
    yield* safePath(orgId, change.path);
    const parsed = yield* parseFrontMatter(orgId, change.path, change.content, true);
    const source =
      change.sourceEventId === undefined
        ? {
            saidBy: ctx.agentId,
            trust: "agent" as const,
            source: `wakeup:${wakeupId}`,
            kind: undefined,
          }
        : ctx.sources.get(change.sourceEventId);
    if (!source)
      return yield* new MemoryWriteRejected({ reason: "Source is not in the current batch" });
    const fm = parsed.frontMatter;
    const folder = fm.kind === "person" ? "people" : `${fm.kind}s`;
    if (!change.path.startsWith(`${folder}/`))
      return yield* new MemoryWriteRejected({ reason: "Kind does not match path" });
    const branch = ctx.level === "L0" ? shadowBranch(ctx.agentId) : mainBranch;
    const recordedSlots = yield* readBranchSlots(orgId, branch);
    const items: Array<MemoryItemHead & { readonly duplicate: boolean }> = [];
    const bodies = new Map<string, string>();
    for (const [file, slot] of recordedSlots) {
      if (!folders.some((f) => file.startsWith(`${f}/`))) continue;
      const parsedItem = yield* parseFrontMatter(orgId, file, slot.content).pipe(Effect.result);
      if (parsedItem._tag === "Failure") {
        if (file === change.path)
          return yield* new MemoryWriteRejected({
            reason: "Cannot overwrite malformed recorded item",
          });
        continue;
      }
      if (file === change.path && parsedItem.success.frontMatter.kind !== fm.kind)
        return yield* new MemoryWriteRejected({ reason: "Cannot change recorded item kind" });
      items.push({ ...parsedItem.success.frontMatter, orgId, path: file, duplicate: false });
      bodies.set(file, parsedItem.success.body);
    }
    for (const [file, text] of state.files) {
      if (file.startsWith("journal/") || file === "INDEX.md") continue;
      const staged = yield* parseFrontMatter(orgId, file, text);
      const idx = items.findIndex((item) => item.path === file);
      const head = { ...staged.frontMatter, orgId, path: file, duplicate: false };
      if (idx < 0) items.push(head);
      else items[idx] = head;
      bodies.set(file, staged.body);
    }
    const existing = items.find((item) => item.id === fm.id);
    if (
      change.createOnly &&
      existing !== undefined &&
      (recordedSlots.has(change.path) || state.changes.get(change.path)?.change.createOnly !== true)
    )
      return yield* new MemoryConflict({ existingId: fm.id });
    if (
      existing !== undefined &&
      existing.sensitive !== false &&
      fm.sensitive === false &&
      change.label !== "share"
    )
      return yield* new MemoryWriteRejected({ reason: REFUSAL_WORDS.shareItem });

    const rank = (trust: string) => ["external", "agent", "member", "owner"].indexOf(trust);
    const superseded =
      change.supersedes === undefined
        ? undefined
        : items.find((item) => item.id === change.supersedes);
    const supersessionHash =
      change.supersedes === undefined ? undefined : sha256Hex(stringify(change));
    if (
      superseded?.status === "superseded" &&
      superseded.superseded_by === fm.id &&
      state.supersessions.get(change.path) === supersessionHash
    )
      return;
    if (
      change.supersedes !== undefined &&
      (!superseded ||
        superseded.status !== "open" ||
        superseded.kind !== fm.kind ||
        rank(source.trust) < rank(superseded.trust) ||
        superseded.private_to !== fm.private_to ||
        Date.parse(fm.recorded_at) < Date.parse(superseded.recorded_at) ||
        superseded.id === fm.id)
    )
      return yield* new MemoryWriteRejected({
        reason: "Supersession requires the same source and kind",
      });

    const differs = Effect.fnUntraced(function* (
      item: MemoryItemFrontMatter & { readonly path: string },
    ) {
      const body = bodies.get(item.path) ?? (yield* memory.readItemQuietly(orgId, item.id)).body;
      return body !== parsed.body || item.title !== fm.title;
    });

    for (const item of items) {
      if (item.id === fm.id && item.kind === fm.kind && item.id !== change.supersedes) {
        const different = yield* differs(item);
        if (
          (change.label === undefined && rank(source.trust) < rank(item.trust)) ||
          (fm.status !== item.status &&
            !(item.status === "open" && ["done", "cancelled"].includes(fm.status)))
        )
          return yield* new MemoryConflict({ existingId: item.id });
        if (different) return yield* new MemoryConflict({ existingId: item.id });
        const mutable = new Set([
          "orgId",
          "path",
          "duplicate",
          "status",
          "trust",
          "said_by",
          "source",
          "source_event",
          "quote",
          "sensitive",
          "shared_by",
        ]);
        if (fm.sender_mail_voice !== true || source.saidBy === item.said_by)
          mutable.add("sender_mail_voice");
        if (item.invalid_at === null) mutable.add("invalid_at");
        if (source.kind === "owner_check" && source.itemId === item.id && source.action === "keep")
          mutable.add("review_by");
        if (changedKeys(item, fm).some((key) => !mutable.has(key)))
          return yield* new MemoryConflict({ existingId: item.id });
      }
      if (
        (item.path === change.path && item.id !== fm.id) ||
        (item.id === fm.id && item.path !== change.path)
      )
        return yield* new MemoryWriteRejected({ reason: "Cannot replace a different item" });
    }

    const senderMailVoice =
      fm.sender_mail_voice ??
      existing?.sender_mail_voice ??
      (existing === undefined && (fm.kind === "claim" || fm.kind === "person") ? false : undefined);
    const requestedTrust =
      fm.trust === "external" ||
      (fm.trust === "agent" && source.trust !== "external") ||
      (fm.trust === "member" && source.trust === "owner")
        ? fm.trust
        : source.trust;
    const citedText = "text" in source ? source.text : undefined;
    const verifiedQuote = !existing && fm.kind !== "deferral" && quoteMatches(fm.quote, citedText);
    const downgraded =
      !existing &&
      fm.kind !== "deferral" &&
      (requestedTrust === "owner" || requestedTrust === "member") &&
      !verifiedQuote;
    const trust = downgraded ? "agent" : requestedTrust;
    const saidBy =
      downgraded ||
      (!existing &&
        fm.kind !== "deferral" &&
        trust === "agent" &&
        (source.trust === "owner" || source.trust === "member"))
        ? ctx.agentId
        : source.saidBy;
    const fields = {
      ...fm,
      ...(senderMailVoice === undefined ? {} : { sender_mail_voice: senderMailVoice }),
      said_by: saidBy,
      source: source.source,
      source_event: change.sourceEventId,
      trust,
      review_by: fm.review_by,
    };
    const { quote: _quote, ...unquoted } = fields;
    const text = render(
      existing
        ? {
            ...unquoted,
            trust: existing.trust,
            said_by: existing.said_by,
            source: existing.source,
            source_event: existing.source_event,
            ...(existing.quote === undefined ? {} : { quote: existing.quote }),
          }
        : fm.kind === "deferral" || verifiedQuote
          ? fields
          : unquoted,
      parsed.body,
    );
    yield* parseFrontMatter(orgId, change.path, text);

    const scanFiles: Array<{ path: string; content: Buffer }> = [
      { path: change.path, content: Buffer.from(text) },
    ];
    let supersededEntry: { readonly path: string; readonly text: string } | undefined;
    if (superseded) {
      const oldBody =
        bodies.get(superseded.path) ?? (yield* memory.readItemQuietly(orgId, superseded.id)).body;
      const { orgId: _org, path: oldPath, duplicate: _duplicate, ...oldFields } = superseded;
      const oldText = render({ ...oldFields, status: "superseded", superseded_by: fm.id }, oldBody);
      supersededEntry = { path: oldPath, text: oldText };
      scanFiles.push({ path: oldPath, content: Buffer.from(oldText) });
    }
    const findings = yield* scanner.scan({ orgId, files: scanFiles });
    if (findings.length > 0) return yield* new MemorySecretBlocked({ orgId, findings });

    if (supersededEntry !== undefined) {
      state.files.set(supersededEntry.path, supersededEntry.text);
    }
    state.files.set(change.path, text);
    if (supersessionHash !== undefined) state.supersessions.set(change.path, supersessionHash);
    const versions = new Map(state.changes.get(change.path)?.versions);
    for (const file of superseded === undefined ? [change.path] : [change.path, superseded.path]) {
      if (!versions.has(file)) versions.set(file, recordedSlots.get(file)?.sha256);
    }
    state.changes.set(change.path, { change, title: fm.title, branch, versions });
  });

  return MemoryWriter.of({
    stage: Effect.fn("MemoryWriter.stage")((orgId, wakeupId, change) =>
      observedWrite(
        orgId,
        "stage-note",
        report(
          orgId,
          wakeupId,
          Effect.gen(function* () {
            const { ctx, state } = yield* session(orgId, wakeupId);
            yield* stageChange(orgId, wakeupId, ctx, state, change);
          }),
        ),
      ),
    ),

    stagedDeferral: Effect.fn("MemoryWriter.stagedDeferral")((orgId, wakeupId, itemId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const { state } = yield* session(orgId, wakeupId);
          const filePath = `deferrals/${itemId}.md`;
          const content =
            state.changes.get(filePath)?.change.createOnly === true
              ? state.files.get(filePath)
              : undefined;
          if (content === undefined) return undefined;
          const { frontMatter, body } = yield* parseFrontMatter(orgId, filePath, content);
          return { head: { ...frontMatter, orgId, path: filePath, duplicate: false }, body };
        }),
      ),
    ),

    dropStagedDeferral: Effect.fn("MemoryWriter.dropStagedDeferral")((orgId, wakeupId, itemId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const { state } = yield* session(orgId, wakeupId);
          const filePath = `deferrals/${itemId}.md`;
          if (state.changes.get(filePath)?.change.createOnly !== true)
            return yield* new MemoryNotFound({ orgId, id: itemId });
          state.files.delete(filePath);
          state.changes.delete(filePath);
        }),
      ),
    ),

    appendJournal: Effect.fn("MemoryWriter.appendJournal")((orgId, wakeupId, lines) => {
      const append = Effect.gen(function* () {
        const key = sessionKey(orgId, wakeupId);
        if (finished.has(key) && !sessions.has(key)) return;
        const { state } = yield* session(orgId, wakeupId);
        state.lines.push(...lines);
      });
      return lines.length === 0
        ? locked(orgId, append)
        : observedWrite(orgId, "stage-journal", append);
    }),

    staged: Effect.fn("MemoryWriter.staged")((orgId, wakeupId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const { ctx, state } = yield* session(orgId, wakeupId);
          if (state.files.size + state.lines.length > 0) return true;
          return yield* lostOnRestart(orgId, wakeupId, ctx, state);
        }),
      ),
    ),

    discard: Effect.fn("MemoryWriter.discard")((orgId, wakeupId) =>
      locked(
        orgId,
        Effect.sync(() => {
          const key = sessionKey(orgId, wakeupId);
          sessions.delete(key);
          rememberFinished(key);
        }),
      ),
    ),

    commitWakeup: Effect.fn("MemoryWriter.commitWakeup")((orgId, wakeupId, outcome) =>
      observedWrite(
        orgId,
        "wake-up",
        report(
          orgId,
          wakeupId,
          Effect.gen(function* () {
            const { ctx, state } = yield* session(orgId, wakeupId);
            const key = sessionKey(orgId, wakeupId);
            return yield* Effect.gen(function* () {
              const branch = ctx.level === "L0" ? shadowBranch(ctx.agentId) : mainBranch;
              if (outcome === "failed") {
                state.files.clear();
                state.changes.clear();
                state.supersessions.clear();
              }
              const { combined: currentSlots, own: ownSlots } = yield* readBranchSlotLayers(
                orgId,
                branch,
              );
              const isShadow = scopeForBranch(branch, mainBranch) !== AVALON_SCOPE_COMPANY;

              const conflicts: Array<string> = [];
              const droppedFiles = new Set<string>();
              const expectedSha256s = new Map<string, string | null>();
              const expectedMainSha256s = new Map<string, string | null>();
              for (const [changePath, meta] of state.changes) {
                let conflicted = false;
                for (const [file, recordedSha] of meta.versions) {
                  const actualSha = currentSlots.get(file)?.sha256;
                  if (actualSha !== recordedSha) {
                    conflicted = true;
                    break;
                  }
                }
                if (conflicted) {
                  conflicts.push(meta.title);
                  droppedFiles.add(changePath);
                  for (const file of meta.versions.keys()) droppedFiles.add(file);
                } else {
                  for (const [file, recordedSha] of meta.versions) {
                    if (isShadow) {
                      const ownSha = ownSlots.get(file)?.sha256 ?? null;
                      expectedSha256s.set(file, ownSha);
                      if (ownSha === null) {
                        expectedMainSha256s.set(file, recordedSha ?? null);
                      }
                    } else {
                      expectedSha256s.set(file, recordedSha ?? null);
                    }
                  }
                }
              }

              const toWrite = new Map<string, string>();
              for (const [file, content] of state.files) {
                if (!droppedFiles.has(file)) toWrite.set(file, content);
              }

              const retiredIds: Array<string> = [];
              const outsideItems: Array<{
                readonly itemId: string;
                readonly outsideSource: string | null | undefined;
                readonly supersedes?: string;
              }> = [];

              for (const [file, content] of toWrite) {
                if (!ScopedMarkdownMemory.isMemoryItemPath(file)) continue;
                const parsed = yield* parseFrontMatter(orgId, file, content).pipe(Effect.result);
                if (parsed._tag === "Success") {
                  const fm = parsed.success.frontMatter;
                  if (fm.invalid_at !== null || fm.superseded_by !== null) retiredIds.push(fm.id);
                  const meta = state.changes.get(file);
                  if (meta !== undefined) {
                    outsideItems.push({
                      itemId: fm.id,
                      outsideSource: meta.change.outsideSource,
                      ...(meta.change.supersedes === undefined
                        ? {}
                        : { supersedes: meta.change.supersedes }),
                    });
                  }
                }
              }

              const restarted = yield* lostOnRestart(orgId, wakeupId, ctx, state);
              const journalLines = restarted ? [...state.lines, RESTART_JOURNAL_LINE] : state.lines;
              if (journalLines.length > 0) {
                const entry = yield* journalEntry(ctx, outcome, journalLines);
                const existingJournal = currentSlots.get(entry.path)?.content ?? "";
                toWrite.set(
                  entry.path,
                  existingJournal === ""
                    ? entry.text
                    : `${existingJournal.trimEnd()}\n\n${entry.text}`,
                );
              }

              if (toWrite.size === 0) {
                const commit = yield* memory.anchor(orgId, branch);
                return conflicts.length > 0 ? { commit, conflicts } : { commit };
              }

              const retireInTx = branch === mainBranch && retiredIds.length > 0;
              const recordOutsideInTx = outsideItems.length > 0;
              const commit = yield* writeFilesToScope(orgId, branch, toWrite, "agent", {
                expectedSha256s,
                ...(expectedMainSha256s.size > 0 ? { expectedMainSha256s } : {}),
                subject: `avalon(${ctx.agentId}): wake-up ${wakeupId}`,
                ...(retireInTx || recordOutsideInTx
                  ? {
                      landed: Effect.fn("MemoryWriter.commitWakeup.landed")(function* () {
                        if (retireInTx) yield* endSharing(orgId, retiredIds);
                        if (recordOutsideInTx) yield* recordOutsideLabels(orgId, outsideItems);
                      }),
                    }
                  : {}),
              });
              return conflicts.length > 0 ? { commit, conflicts } : { commit };
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  sessions.delete(key);
                  rememberFinished(key);
                }),
              ),
            );
          }),
        ),
      ),
    ),

    readRulesBook: Effect.fn("MemoryWriter.readRulesBook")((orgId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const head = yield* memory.anchor(orgId, mainBranch);
          const { book, oversizedBytes } = yield* memory.readRulesBook(orgId, head);
          if (oversizedBytes !== undefined) {
            return yield* new AvalonMemoryRulesTooLarge({
              message: `Standing rules exceed the ${maxBlobBytes}-byte limit.`,
              revision: book.revision,
              sizeBytes: oversizedBytes,
              maxBytes: maxBlobBytes,
            });
          }
          return book;
        }),
      ),
    ),

    saveRulesBook: Effect.fn("MemoryWriter.saveRulesBook")((input, authenticate) =>
      observedWrite(
        input.orgId,
        "online-copy",
        Effect.gen(function* () {
          const author = yield* authenticate;
          const bytes = Buffer.byteLength(input.text, "utf8");
          const head = yield* memory.anchor(input.orgId, mainBranch);
          const { book: current } = yield* memory.readRulesBook(input.orgId, head);
          if (bytes > maxBlobBytes) {
            return yield* new AvalonMemoryRulesTooLarge({
              message: `Standing rules exceed the ${maxBlobBytes}-byte limit.`,
              revision: current.revision,
              sizeBytes: bytes,
              maxBytes: maxBlobBytes,
            });
          }
          if (input.revision !== current.revision) {
            return yield* new AvalonMemoryRulesChanged({
              message: "Standing rules changed since you opened them.",
              current,
            });
          }
          const findings = yield* scanner.scan({
            orgId: input.orgId,
            files: [{ path: "rules.md", content: Buffer.from(input.text, "utf8") }],
          });
          if (findings.length > 0) {
            return yield* new AvalonChatError({
              reason: "invalid_state",
              message: "Standing rules can't contain credentials.",
            });
          }
          const commit = yield* writeFilesToScope(
            input.orgId,
            mainBranch,
            new Map([["rules.md", input.text]]),
            "person",
            {
              rebuildIndex: false,
              subject: "Update standing rules in Avalon Flow",
              rulesAuthor: author,
            },
          );
          const { book: updated } = yield* memory.readRulesBook(input.orgId, commit);
          return updated;
        }),
      ),
    ),

    dreamBase: Effect.fn("MemoryWriter.dreamBase")((orgId) =>
      locked(
        orgId,
        Effect.gen(function* () {
          const slots = yield* readBranchSlots(orgId, mainBranch);
          const head = computeScopeHead(slots);
          const files = new Map<string, Buffer>();
          const shas = new Map<string, string>();
          for (const [file, slot] of slots) {
            files.set(file, Buffer.from(slot.content, "utf8"));
            shas.set(file, slot.sha256);
          }
          dreamBaseShas.set(`${orgId}\0${head}`, shas);
          return { head, files };
        }),
      ),
    ),

    commitDream: Effect.fn("MemoryWriter.commitDream")((orgId, input) =>
      observedWrite(
        orgId,
        "dream-cleanup",
        Effect.gen(function* () {
          if (!dreamBranch.test(input.branch))
            return yield* new MemoryWriteRejected({ reason: "Invalid dream branch" });
          for (const [file, content] of input.files) {
            if (file === "INDEX.md" || file === "rules.md")
              return yield* new MemoryWriteRejected({
                reason: `${file} cannot be written by dream`,
              });
            yield* safePath(orgId, file, true);
            if (ScopedMarkdownMemory.isMemoryItemPath(file)) {
              const parsed = yield* parseFrontMatter(orgId, file, content);
              const folder =
                parsed.frontMatter.kind === "person" ? "people" : `${parsed.frontMatter.kind}s`;
              if (!file.startsWith(`${folder}/`))
                return yield* new MemoryWriteRejected({ reason: "Kind does not match path" });
            }
          }
          const commit = yield* writeFilesToScope(orgId, input.branch, input.files, "agent", {
            rebuildIndex: false,
          });
          return { commit };
        }),
      ),
    ),

    deleteDreamBranch: Effect.fn("MemoryWriter.deleteDreamBranch")((orgId, branch) =>
      locked(
        orgId,
        Effect.gen(function* () {
          if (!dreamBranch.test(branch))
            return yield* new MemoryWriteRejected({ reason: "Invalid dream branch" });
          const s = yield* requireStore(orgId, "deleteDreamBranch");
          const scopeId = scopeForBranch(branch, mainBranch);
          yield* s
            .deleteScope(orgId, scopeId)
            .pipe(Effect.mapError(failStore(orgId, "deleteDreamBranch")));
          if (memory.forgetBranch !== undefined) {
            yield* memory.forgetBranch(orgId, branch);
          }
        }),
      ),
    ),

    landDream: Effect.fn("MemoryWriter.landDream")((orgId, input) =>
      observedWrite(
        orgId,
        "dream-cleanup",
        Effect.gen(function* () {
          for (const file of input.files.keys()) {
            yield* safePath(orgId, file, true);
          }
          const currentSlots = yield* readBranchSlots(orgId, mainBranch);
          const currentHead = computeScopeHead(currentSlots);
          if (currentHead !== input.base) {
            const baseShas = dreamBaseShas.get(`${orgId}\0${input.base}`);
            const touchedChanged =
              baseShas === undefined ||
              [...input.files.keys()].some(
                (file) => currentSlots.get(file)?.sha256 !== baseShas.get(file),
              );
            if (touchedChanged) {
              return yield* new MemorySyncConflict({
                orgId,
                operation: "dream",
                reason: "Memory changed since the dream read it, so it did not land",
              });
            }
          }
          const now = yield* Clock.currentTimeMillis;
          const ending: Array<string> = [];
          for (const [file, text] of input.files) {
            if (!folders.some((folder) => file.startsWith(`${folder}/`))) continue;
            const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.result);
            if (
              parsed._tag === "Success" &&
              (parsed.success.frontMatter.invalid_at !== null ||
                parsed.success.frontMatter.superseded_by !== null ||
                endedBy(parsed.success.frontMatter, now))
            ) {
              ending.push(parsed.success.frontMatter.id);
            }
          }
          const commit = yield* writeFilesToScope(orgId, mainBranch, input.files, "agent", {
            landed: Effect.fn("MemoryWriter.landDream.landed")(function* (head: string) {
              if (ending.length > 0) yield* endSharing(orgId, ending);
              yield* input.landed(head);
            }),
            subject: input.message.split("\n")[0] ?? "dream",
          });
          return { commit };
        }),
      ),
    ),

    undoChange: Effect.fn("MemoryWriter.undoChange")((orgId, input) =>
      observedWrite(
        orgId,
        "undo",
        Effect.gen(function* () {
          if (
            !/^[a-zA-Z0-9_-]+$/.test(input.agentId) ||
            (input.branch !== mainBranch && input.branch !== shadowBranch(input.agentId)) ||
            !folders.some((folder) => input.path.startsWith(`${folder}/`))
          ) {
            return yield* new MemoryWriteRejected({ reason: "Invalid undo target" });
          }
          const s = yield* requireStore(orgId, "undoRead");
          const scopeId = scopeForBranch(input.branch, mainBranch);
          const admitted = new Set<AvalonScopeId>([scopeId]);
          const currentSlots = yield* readBranchSlots(orgId, input.branch);
          const currentSlot = currentSlots.get(input.path);
          if (currentSlot === undefined) return { _tag: "stale" as const };
          const currentText = currentSlot.content;
          if (input.codingAgent !== undefined) {
            const parsed = yield* parseFrontMatter(orgId, input.path, currentText);
            yield* input.codingAgent.admit({
              head: { ...parsed.frontMatter, orgId, path: input.path },
              body: parsed.body,
            });
          }

          const undoKey = `${orgId}\0${input.branch}\0${input.commit}\0${input.path}`;
          const recorded = undoRecords.get(undoKey);
          let previousSha: string | null;
          if (recorded !== undefined) {
            if (currentSlot.sha256 !== recorded.writtenSha) return { _tag: "stale" as const };
            previousSha = recorded.baseSha;
          } else {
            const currentHead = yield* memory.anchor(orgId, input.branch);
            if (currentHead !== input.commit) return { _tag: "stale" as const };
            const versions = yield* s
              .history({ orgId, scopeId, path: input.path }, admitted)
              .pipe(Effect.mapError(failStore(orgId, "undoHistory")));
            previousSha = versions.at(-1)?.previousSha256 ?? null;
          }

          let restoredText: string;
          if (previousSha !== null) {
            restoredText = yield* s
              .readVersion({ orgId, scopeId, path: input.path }, previousSha, admitted)
              .pipe(Effect.mapError(failStore(orgId, "undoReadVersion")));
          } else {
            const parsed = yield* parseFrontMatter(orgId, input.path, currentText);
            const invalidAt = DateTime.formatIso(
              DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
            );
            restoredText = render({ ...parsed.frontMatter, invalid_at: invalidAt }, parsed.body);
          }

          const { frontMatter } = yield* parseFrontMatter(orgId, input.path, restoredText);
          if (
            input.codingAgent !== undefined &&
            (previousSha === null ||
              endedBy(frontMatter, yield* Clock.currentTimeMillis) ||
              frontMatter.superseded_by !== null)
          ) {
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "A coding agent's key never deletes or archives anything.",
            });
          }
          if (frontMatter.id !== input.itemId) {
            return yield* new MemoryWriteRejected({ reason: "Invalid undo target" });
          }

          const commit = yield* writeFilesToScope(
            orgId,
            input.branch,
            new Map([[input.path, restoredText]]),
            "person",
            {
              subject: `avalon(${input.agentId}): owner${input.codingAgent === undefined ? "" : " (coding agent)"} undo ${input.itemId}`,
              coding: input.codingAgent !== undefined,
              landed: () => endSharing(orgId, [input.itemId]),
            },
          );
          return { _tag: "undone" as const, commit };
        }),
      ),
    ),

    relabel: Effect.fn("MemoryWriter.relabel")((orgId, input) =>
      observedWrite(
        orgId,
        "sharing",
        Effect.gen(function* () {
          const item = yield* memory.readItemQuietly(orgId, input.itemId);
          const slots = yield* readBranchSlots(orgId, mainBranch);
          const current = slots.get(item.head.path);
          if (current === undefined) return yield* new MemoryNotFound({ orgId, id: input.itemId });
          const { frontMatter, body } = yield* parseFrontMatter(
            orgId,
            item.head.path,
            current.content,
          );
          if (frontMatter.id !== input.itemId)
            return yield* new MemoryNotFound({ orgId, id: input.itemId });
          const { shared_by: _before, ...kept } = frontMatter;
          const next = input.sensitive
            ? { ...kept, sensitive: true }
            : {
                ...kept,
                sensitive: false,
                shared_by: {
                  person: input.person,
                  at: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
                },
              };
          const labelled = { ...next, orgId, path: item.head.path };
          if (frontMatter.sensitive === input.sensitive) return { head: labelled };
          yield* writeFilesToScope(
            orgId,
            mainBranch,
            new Map([[item.head.path, render(next, body)]]),
            "person",
          );
          return { head: labelled };
        }),
      ),
    ),

    retire: Effect.fn("MemoryWriter.retire")((orgId, input) =>
      observedWrite(
        orgId,
        "forget",
        Effect.gen(function* () {
          const item = yield* memory.readItemQuietly(orgId, input.itemId);
          const slots = yield* readBranchSlots(orgId, mainBranch);
          const current = slots.get(item.head.path);
          if (current === undefined) return yield* new MemoryNotFound({ orgId, id: input.itemId });
          const { frontMatter, body } = yield* parseFrontMatter(
            orgId,
            item.head.path,
            current.content,
          );
          if (frontMatter.id !== input.itemId)
            return yield* new MemoryNotFound({ orgId, id: input.itemId });
          yield* endSharing(orgId, [input.itemId]);
          const now = yield* Clock.currentTimeMillis;
          if (endedBy(frontMatter, now)) return { retired: false };
          const invalidAt = DateTime.formatIso(DateTime.makeUnsafe(now));
          yield* writeFilesToScope(
            orgId,
            mainBranch,
            new Map([[item.head.path, render({ ...frontMatter, invalid_at: invalidAt }, body)]]),
            "person",
          );
          return { retired: true };
        }),
      ),
    ),

    restore: Effect.fn("MemoryWriter.restore")((orgId, input) =>
      observedWrite(
        orgId,
        "restore",
        Effect.gen(function* () {
          const item = yield* memory.readItemQuietly(orgId, input.itemId);
          const slots = yield* readBranchSlots(orgId, mainBranch);
          const current = slots.get(item.head.path);
          if (current === undefined) return yield* new MemoryNotFound({ orgId, id: input.itemId });
          const { frontMatter, body } = yield* parseFrontMatter(
            orgId,
            item.head.path,
            current.content,
          );
          if (frontMatter.id !== input.itemId)
            return yield* new MemoryNotFound({ orgId, id: input.itemId });
          if (
            !endedBy(frontMatter, yield* Clock.currentTimeMillis) ||
            frontMatter.superseded_by !== null
          )
            return { restored: false };
          yield* writeFilesToScope(
            orgId,
            mainBranch,
            new Map([[item.head.path, render({ ...frontMatter, invalid_at: null }, body)]]),
            "person",
          );
          return { restored: true };
        }),
      ),
    ),

    recordDecision: Effect.fn("MemoryWriter.recordDecision")((orgId, input) =>
      observedWrite(
        orgId,
        "decision",
        Effect.gen(function* () {
          const filePath = `decisions/${input.itemId}.md`;
          yield* safePath(orgId, filePath);
          const slots = yield* readBranchSlots(orgId, mainBranch);
          if (slots.has(filePath)) return { recorded: false };
          const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
          const text = render(
            {
              id: input.itemId,
              kind: "decision",
              title: input.title,
              status: "open",
              due: null,
              chat: input.chat,
              recorded_at: at,
              valid_from: at,
              invalid_at: null,
              superseded_by: null,
              review_by: null,
              source: input.source,
              said_by: input.saidBy,
              trust: input.trust,
              links: [input.link],
              sensitive: true,
            },
            `${input.body.trim()}\n`,
          );
          yield* parseFrontMatter(orgId, filePath, text);
          yield* writeFilesToScope(
            orgId,
            mainBranch,
            new Map([[filePath, text]]),
            "system",
            input.outsideSource === undefined
              ? undefined
              : {
                  landed: () =>
                    recordOutsideLabels(orgId, [
                      { itemId: input.itemId, outsideSource: input.outsideSource },
                    ]),
                },
          );
          return { recorded: true };
        }),
      ),
    ),

    reconcileSharing: Effect.fn("MemoryWriter.reconcileSharing")((orgId) =>
      observedWrite(
        orgId,
        "retired-sharing",
        Effect.gen(function* () {
          const slots = yield* readBranchSlots(orgId, mainBranch);
          const head = computeScopeHead(slots);
          if (reconciledHeads.get(orgId) === head) return;
          const now = yield* Clock.currentTimeMillis;
          const ending: Array<string> = [];
          for (const [file, slot] of slots) {
            if (!folders.some((folder) => file.startsWith(`${folder}/`))) continue;
            const parsed = yield* parseFrontMatter(orgId, file, slot.content).pipe(Effect.result);
            if (
              parsed._tag === "Success" &&
              (parsed.success.frontMatter.invalid_at !== null ||
                parsed.success.frontMatter.superseded_by !== null ||
                endedBy(parsed.success.frontMatter, now))
            ) {
              ending.push(parsed.success.frontMatter.id);
            }
          }
          if (ending.length > 0) yield* endSharing(orgId, ending);
          reconciledHeads.set(orgId, head);
        }),
      ),
    ),

    stripQuotes: Effect.fn("MemoryWriter.stripQuotes")((orgId) =>
      observedWrite(
        orgId,
        "deleted-quotes",
        Effect.gen(function* () {
          const s = yield* requireStore(orgId, "stripQuotesRead");
          const scopeRows = yield* sql<{
            scopeId: AvalonScopeId;
          }>`SELECT DISTINCT scope_id AS "scopeId"
            FROM avalon_memory_slots WHERE org_id = ${orgId}
            UNION
            SELECT DISTINCT scope_id AS "scopeId" FROM avalon_memory_slot_versions
            WHERE org_id = ${orgId}
            ORDER BY 1`.pipe(Effect.mapError(toPersistenceSqlError("MemoryWriter.stripQuotes")));

          let anyChanged = false;
          for (const { scopeId } of scopeRows) {
            yield* Effect.gen(function* () {
              const admitted = new Set<AvalonScopeId>([scopeId]);
              const scopeSlots = yield* s
                .readScope(orgId, scopeId, admitted)
                .pipe(Effect.mapError(failStore(orgId, "stripQuotesRead")));
              if (scopeSlots.size === 0) return;

              const itemPaths = [...scopeSlots.keys()].filter((file) =>
                ScopedMarkdownMemory.isMemoryItemPath(file),
              );
              if (itemPaths.length === 0) return;

              // Gather every chat source cited by a `quote` in either the current slot or any
              // historical version, so we catch tainted quotes even in superseded versions.
              const allCitedSources = new Set<string>();
              const candidates = new Set<string>();
              for (const file of itemPaths) {
                const slot = scopeSlots.get(file)!;
                const currentSource = quotedChatSource(slot.content);
                if (currentSource !== undefined) {
                  allCitedSources.add(currentSource);
                  candidates.add(file);
                }
                const versionShas = yield* s
                  .versionShas({ orgId, scopeId, path: file }, admitted)
                  .pipe(Effect.mapError(failStore(orgId, "stripQuotesHistory")));
                const seenShas = new Set<string>([slot.sha256]);
                for (const sha256 of versionShas) {
                  if (seenShas.has(sha256)) continue;
                  seenShas.add(sha256);
                  const oldText = yield* s
                    .readVersion({ orgId, scopeId, path: file }, sha256, admitted)
                    .pipe(Effect.mapError(failStore(orgId, "stripQuotesReadVersion")));
                  const oldSource = quotedChatSource(oldText);
                  if (oldSource !== undefined) {
                    allCitedSources.add(oldSource);
                    candidates.add(file);
                  }
                }
              }
              if (allCitedSources.size === 0) return;

              const present = yield* presentChatSources(orgId, allCitedSources).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("MemoryWriter.stripQuotesPresent")),
              );

              let scopeChanged = false;
              let eraseFailure: MemoryError | undefined;
              for (const file of candidates) {
                const res = yield* s
                  .eraseTransform(
                    { orgId, scopeId, path: file },
                    {
                      by: "system",
                      admitted,
                      transform: (text) => {
                        const source = quotedChatSource(text);
                        if (source === undefined || present.has(source)) {
                          return { changed: false, nextContent: text };
                        }
                        const next = withoutQuote(text);
                        return { changed: next !== text, nextContent: next };
                      },
                    },
                  )
                  .pipe(Effect.mapError(failStore(orgId, "stripQuotesErase")), Effect.result);
                // Each slot commits separately. Advance the head for earlier erasures before reporting a failure.
                if (res._tag === "Failure") {
                  eraseFailure = res.failure;
                  break;
                }
                if (res.success.erasedNow > 0 || res.success.droppedVersions > 0) {
                  scopeChanged = true;
                  anyChanged = true;
                }
              }

              if (scopeChanged) {
                const branch = branchForScope(scopeId);
                if (branch !== undefined) {
                  const previousHead = yield* memory.anchor(orgId, branch);
                  const nextSlots = yield* readBranchSlots(orgId, branch);
                  const nextHead = computeScopeHead(nextSlots);
                  if (nextHead !== previousHead) {
                    yield* memory.record(orgId, branch, previousHead, nextHead, {
                      subject: "avalon: strip deleted quotes",
                    });
                  }
                }
              }
              if (eraseFailure !== undefined) return yield* eraseFailure;
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon could not strip deleted quotes in memory scope", {
                  orgId,
                  scopeId,
                  cause: String(cause),
                }),
              ),
            );
          }
          if (anyChanged) {
            yield* memory
              .rebuildCache(orgId, { forgetPins: true })
              .pipe(Effect.orElseSucceed(() => undefined));
          }
        }),
      ),
    ),
  });
});

export const layer = Layer.effect(MemoryWriter, make).pipe(Layer.provide(MemoryCache.layer));
