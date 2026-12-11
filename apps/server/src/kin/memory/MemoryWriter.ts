import {
  KIN_SCOPE_COMPANY,
  KinChatError,
  KinMemoryRulesChanged,
  type KinMemoryRulesPairAgain,
  KinMemoryRulesTooLarge,
  type KinMemoryRules,
  type KinMemorySaveRulesInput,
  type KinAgentId,
  type KinChatId,
  type KinMemoryItemId,
  type KinOrgId,
  type KinPersonId,
  type KinScopeId,
  type MemoryItemFrontMatter,
  type MemoryItemHead,
  type MemoryTrust,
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
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sha256Hex } from "../shortHash.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import { ScopedMemoryStore } from "../storage/ScopedMemoryStore.ts";
import { asPersonWaits } from "../triggers/deferralGithub.ts";
import { buildIndex } from "./buildIndex.ts";
import { changedKeys, endedBy, MemoryItemError, parseFrontMatter } from "./frontMatter.ts";
import { journalEntry, MemoryJournalError, type JournalContext } from "./journal.ts";
import { quoteMatches } from "./keeping.ts";
import { kinShapeFailure } from "./lint.ts";
import {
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
  scopeForBranch,
  shadowBranch,
} from "./Memory.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import { deletedQuotes } from "./quoteAccess.ts";
import { KinSecretScan, KinSecretScanError } from "./secretScan.ts";
import { recordOutsideLabels as persistOutsideLabels, retireLabels } from "./sensitivity.ts";
import { observeMemoryWrite, type MemoryWriteOperation } from "./writeFailure.ts";

export const RESTART_JOURNAL_LINE =
  "Avalon Flow restarted during this turn; what was noted before the restart may not have been saved.";
const FINISHED_KEPT = 1_000;
const RESTART_OWNER_NOTICE =
  "Avalon Flow restarted while an agent was working, so something it said it saved may not have been kept. If it matters, tell it again.";

export interface WakeupContext extends JournalContext {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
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
      orgId: KinOrgId,
      wakeupId: string,
    ) => Effect.Effect<WakeupContext, MemoryWriteRejected | PersistenceSqlError>;
  }
>()("t3/kin/memory/MemoryWriter/MemoryWriterAuthority") {}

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
  readonly orgId: KinOrgId;
  readonly wakeupId: string;
  readonly error:
    | MemoryCheckoutInvalid
    | MemorySyncConflict
    | MemorySecretBlocked
    | KinSecretScanError;
};

export class MemoryWriterHooks extends Context.Service<
  MemoryWriterHooks,
  {
    readonly notify: (notice: WriterNotice) => Effect.Effect<void>;
  }
>()("t3/kin/memory/MemoryWriter/MemoryWriterHooks") {}

export interface MemoryUndo {
  readonly agentId: KinAgentId;
  readonly itemId: KinMemoryItemId;
  readonly path: string;
  readonly branch: string;
  readonly base: string;
  readonly commit: string;
  readonly codingAgent?: {
    readonly personId: KinPersonId;
    readonly admit: (item: MemoryCache.MemoryItem) => Effect.Effect<void, KinChatError>;
  };
}

export type MemoryUndoResult =
  | { readonly _tag: "undone"; readonly commit: string }
  | { readonly _tag: "stale" };

export interface KinDecision {
  readonly itemId: KinMemoryItemId;
  readonly title: string;
  readonly body: string;
  readonly saidBy: string;
  readonly trust: MemoryTrust;
  readonly source: string;
  readonly chat: KinChatId;
  readonly link: string;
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
  | KinSecretScanError
  | MemorySecretBlocked;

export class MemoryWriter extends Context.Service<
  MemoryWriter,
  {
    readonly stage: (
      orgId: KinOrgId,
      wakeupId: string,
      change: MemoryChange,
    ) => Effect.Effect<void, Failure>;
    readonly stagedDeferral: (
      orgId: KinOrgId,
      wakeupId: string,
      itemId: KinMemoryItemId,
    ) => Effect.Effect<MemoryCache.MemoryItem | undefined, Failure>;
    readonly dropStagedDeferral: (
      orgId: KinOrgId,
      wakeupId: string,
      itemId: KinMemoryItemId,
    ) => Effect.Effect<void, Failure>;
    readonly appendJournal: (
      orgId: KinOrgId,
      wakeupId: string,
      lines: ReadonlyArray<string>,
    ) => Effect.Effect<void, Failure>;
    readonly staged: (orgId: KinOrgId, wakeupId: string) => Effect.Effect<boolean, Failure>;
    readonly discard: (orgId: KinOrgId, wakeupId: string) => Effect.Effect<void, Failure>;
    readonly commitWakeup: (
      orgId: KinOrgId,
      wakeupId: string,
      outcome: "completed" | "failed",
    ) => Effect.Effect<{ commit: string; conflicts?: ReadonlyArray<string> }, Failure>;
    readonly readRulesBook: (
      orgId: KinOrgId,
    ) => Effect.Effect<KinMemoryRules, Failure | KinMemoryRulesTooLarge>;
    readonly saveRulesBook: (
      input: KinMemorySaveRulesInput,
      authenticate: Effect.Effect<string, KinChatError | KinMemoryRulesPairAgain>,
    ) => Effect.Effect<
      KinMemoryRules,
      | Failure
      | KinChatError
      | KinMemoryRulesChanged
      | KinMemoryRulesPairAgain
      | KinMemoryRulesTooLarge
    >;
    readonly dreamBase: (
      orgId: KinOrgId,
    ) => Effect.Effect<{ head: string; files: ReadonlyMap<string, Buffer> }, Failure>;
    readonly commitDream: (
      orgId: KinOrgId,
      input: {
        readonly branch: string;
        readonly base: string;
        readonly files: ReadonlyMap<string, string>;
        readonly message: string;
      },
    ) => Effect.Effect<{ commit: string }, Failure>;
    readonly deleteDreamBranch: (orgId: KinOrgId, branch: string) => Effect.Effect<void, Failure>;
    readonly landDream: (
      orgId: KinOrgId,
      input: {
        readonly base: string;
        readonly files: ReadonlyMap<string, string>;
        readonly message: string;
        readonly landed: (commit: string) => Effect.Effect<void, Failure>;
      },
    ) => Effect.Effect<{ commit: string }, Failure>;
    readonly undoChange: (
      orgId: KinOrgId,
      input: MemoryUndo,
    ) => Effect.Effect<MemoryUndoResult, Failure | KinChatError>;
    readonly relabel: (
      orgId: KinOrgId,
      input: {
        readonly itemId: KinMemoryItemId;
        readonly sensitive: boolean;
        readonly person: KinPersonId;
      },
    ) => Effect.Effect<{ readonly head: MemoryItemHead }, Failure>;
    readonly retire: (
      orgId: KinOrgId,
      input: { readonly itemId: KinMemoryItemId; readonly by: "owner" },
    ) => Effect.Effect<{ readonly retired: boolean }, Failure>;
    readonly restore: (
      orgId: KinOrgId,
      input: { readonly itemId: KinMemoryItemId },
    ) => Effect.Effect<{ readonly restored: boolean }, Failure>;
    readonly recordDecision: (
      orgId: KinOrgId,
      input: KinDecision,
    ) => Effect.Effect<{ readonly recorded: boolean }, Failure>;
    readonly reconcileSharing: (orgId: KinOrgId) => Effect.Effect<void, Failure>;
    readonly stripQuotes: (orgId: KinOrgId) => Effect.Effect<void, Failure>;
  }
>()("t3/kin/memory/MemoryWriter") {}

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
  const refresh = yield* KinRefreshObserver;
  const recovery = yield* MemoryRecoveryHooks;
  const authority = yield* MemoryWriterAuthority;
  const hooks = yield* MemoryWriterHooks;
  const scanner = yield* KinSecretScan;
  const config = yield* MemoryConfig;
  const cache = yield* MemoryCache.MemoryCache;
  const mainBranch = config.defaultBranch ?? "main";
  const providedStore = yield* Effect.serviceOption(ScopedMemoryStore);
  const store = memory.store ?? Option.getOrUndefined(providedStore);
  const requireStore = (orgId: KinOrgId, operation: string) =>
    store === undefined
      ? Effect.fail(new MemoryError({ orgId, operation, reason: "ScopedMemoryStore unavailable" }))
      : Effect.succeed(store);

  const endSharing = (orgId: KinOrgId, itemIds: ReadonlyArray<string>) =>
    retireLabels(orgId, itemIds).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(KinRefreshObserver, refresh),
      Effect.mapError(toPersistenceSqlError("MemoryWriter.endSharing")),
    );

  const recordOutsideLabels = (
    orgId: KinOrgId,
    items: ReadonlyArray<{
      readonly itemId: string;
      readonly outsideSource: string | null | undefined;
      readonly supersedes?: string;
    }>,
  ) =>
    persistOutsideLabels(orgId, items).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(KinRefreshObserver, refresh),
      Effect.mapError(toPersistenceSqlError("MemoryWriter.recordOutsideLabels")),
    );

  const sessions = new Map<string, SessionState>();
  const finished = new Set<string>();
  const reconciledHeads = new Map<KinOrgId, string>();
  const dreamBaseShas = new Map<string, ReadonlyMap<string, string>>();
  const serverStartedAt = yield* Clock.currentTimeMillis;
  const restartNotified = new Set<string>();
  const sessionKey = (orgId: KinOrgId, wakeupId: string) => `${orgId}\0${wakeupId}`;

  const lostOnRestart = Effect.fn("MemoryWriter.lostOnRestart")(function* (
    orgId: KinOrgId,
    wakeupId: string,
    ctx: WakeupContext,
    state: SessionState,
  ) {
    if (state.files.size + state.lines.length > 0) return false;
    const [wakeup] = yield* sql<{ startedAt: number }>`SELECT started_at AS "startedAt"
      FROM kin_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`.pipe(
      Effect.mapError(toPersistenceSqlError("MemoryWriter.lostOnRestart")),
    );
    if (wakeup === undefined || wakeup.startedAt >= serverStartedAt) return false;
    const [call] = yield* sql<{ callKey: string }>`SELECT call_key AS "callKey"
      FROM kin_lead_tool_calls
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
        AND call_key NOT LIKE 'schedule:%'
        AND call_key NOT LIKE 'github-review:%'
        AND call_key NOT LIKE 'setup:%'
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

  const failStore = (orgId: KinOrgId, operation: string) => (cause: unknown) =>
    new MemoryError({ orgId, operation, cause });

  const locked = <A, E>(orgId: KinOrgId, effect: Effect.Effect<A, E>) =>
    memory.withWriterLock(orgId, effect);

  const observedWrite = <A, E>(
    orgId: KinOrgId,
    operation: MemoryWriteOperation,
    effect: Effect.Effect<A, E>,
  ) => observeMemoryWrite(recovery.writeEpisode, orgId, operation, locked(orgId, effect));

  const report = <A, E extends Failure>(
    orgId: KinOrgId,
    wakeupId: string,
    effect: Effect.Effect<A, E>,
  ) =>
    effect.pipe(
      Effect.tapError((error) =>
        error._tag === "MemoryCheckoutInvalid" ||
        error._tag === "MemorySyncConflict" ||
        error._tag === "MemorySecretBlocked" ||
        error._tag === "KinSecretScanError"
          ? hooks.notify({ orgId, wakeupId, error })
          : Effect.void,
      ),
    );

  const session = Effect.fn("MemoryWriter.session")(function* (orgId: KinOrgId, wakeupId: string) {
    const ctx = yield* authority.resolve(orgId, wakeupId);
    const key = sessionKey(orgId, wakeupId);
    let state = sessions.get(key);
    if (!state) {
      state = { files: new Map(), lines: [], changes: new Map(), supersessions: new Map() };
      sessions.set(key, state);
    }
    return { ctx, state };
  });

  const safePath = (orgId: KinOrgId, filePath: string, allowJournal = false) => {
    if (!ScopedMarkdownMemory.isAllowedMemoryPath(filePath))
      return Effect.fail(
        new MemoryWriteRejected({ reason: `Unsupported memory path: ${filePath}` }),
      );
    if (!allowJournal && filePath.startsWith("journal/"))
      return Effect.fail(
        new MemoryWriteRejected({ reason: "Use appendJournal for journal additions" }),
      );
    if (filePath !== "INDEX.md" && !filePath.startsWith("journal/") && filePath !== "rules.md") {
      const shape = kinShapeFailure(filePath);
      if (shape !== undefined) return Effect.fail(new MemoryWriteRejected({ reason: shape }));
    }
    return Effect.void;
  };

  const readBranchSlots = Effect.fn("MemoryWriter.readBranchSlots")(function* (
    orgId: KinOrgId,
    branch: string,
  ) {
    yield* memory.anchor(orgId, mainBranch);
    const s = yield* requireStore(orgId, "readScope");
    const scopeId = scopeForBranch(branch, mainBranch);
    const base = new Map(
      yield* s
        .readScope(orgId, KIN_SCOPE_COMPANY, new Set([KIN_SCOPE_COMPANY]))
        .pipe(Effect.mapError(failStore(orgId, "readScope"))),
    );
    if (scopeId !== KIN_SCOPE_COMPANY) {
      const overlay = yield* s
        .readScope(orgId, scopeId, new Set([scopeId]))
        .pipe(Effect.mapError(failStore(orgId, "readScope")));
      for (const [file, entry] of overlay) base.set(file, entry);
    }
    return base;
  });

  const indexFor = Effect.fn("MemoryWriter.indexFor")(function* (
    orgId: KinOrgId,
    combined: ReadonlyMap<string, string>,
  ) {
    const heads = [];
    for (const [file, text] of combined) {
      if (!folders.some((folder) => file.startsWith(`${folder}/`))) continue;
      const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.result);
      if (parsed._tag === "Success")
        heads.push({ ...parsed.success.frontMatter, orgId, path: file });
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
    orgId: KinOrgId,
    branch: string,
    changes: ReadonlyMap<string, string>,
    by: "person" | "agent" | "system",
    options?: {
      readonly rebuildIndex?: boolean;
      readonly landed?: (commit: string) => Effect.Effect<void, Failure>;
    },
  ) {
    const scopeId = scopeForBranch(branch, mainBranch);
    const admitted = new Set<KinScopeId>([scopeId]);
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
    for (const [file, content] of toWrite) {
      yield* s
        .write({ orgId, scopeId, path: file }, { content, by, admitted })
        .pipe(Effect.mapError(failStore(orgId, "write")));
    }

    const nextSlots = yield* readBranchSlots(orgId, branch);
    const commit = computeScopeHead(nextSlots);

    if (options?.landed !== undefined) {
      yield* sql
        .withTransaction(
          memory
            .record(orgId, branch, previousHead, commit)
            .pipe(Effect.andThen(options.landed(commit))),
        )
        .pipe(
          Effect.catchTags({
            SqlError: (cause) => Effect.fail(toPersistenceSqlError("MemoryWriter.landed")(cause)),
          }),
        );
    } else {
      yield* memory.record(orgId, branch, previousHead, commit);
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
    orgId: KinOrgId,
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
        superseded.source !== source.source ||
        Date.parse(fm.recorded_at) <= Date.parse(superseded.recorded_at) ||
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
        const rank = (trust: string) => ["external", "agent", "member", "owner"].indexOf(trust);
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
            const branch = ctx.level === "L0" ? shadowBranch(ctx.agentId) : mainBranch;
            const currentSlots = yield* readBranchSlots(orgId, branch);

            const toWrite = new Map<string, string>(state.files);
            const retiredIds: Array<string> = [];
            const outsideItems: Array<{
              readonly itemId: string;
              readonly outsideSource: string | null | undefined;
              readonly supersedes?: string;
            }> = [];

            for (const [file, content] of state.files) {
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
              sessions.delete(key);
              rememberFinished(key);
              return { commit: yield* memory.anchor(orgId, branch) };
            }

            if (retiredIds.length > 0) yield* endSharing(orgId, retiredIds);
            if (outsideItems.length > 0) yield* recordOutsideLabels(orgId, outsideItems);

            const commit = yield* writeFilesToScope(orgId, branch, toWrite, "agent");
            sessions.delete(key);
            rememberFinished(key);
            return { commit };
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
            return yield* new KinMemoryRulesTooLarge({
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
          yield* authenticate;
          const bytes = Buffer.byteLength(input.text, "utf8");
          const head = yield* memory.anchor(input.orgId, mainBranch);
          const { book: current } = yield* memory.readRulesBook(input.orgId, head);
          if (bytes > maxBlobBytes) {
            return yield* new KinMemoryRulesTooLarge({
              message: `Standing rules exceed the ${maxBlobBytes}-byte limit.`,
              revision: current.revision,
              sizeBytes: bytes,
              maxBytes: maxBlobBytes,
            });
          }
          if (input.revision !== current.revision) {
            return yield* new KinMemoryRulesChanged({
              message: "Standing rules changed since they were loaded.",
              current,
            });
          }
          const commit = yield* writeFilesToScope(
            input.orgId,
            mainBranch,
            new Map([["rules.md", input.text]]),
            "person",
            { rebuildIndex: false },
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
          const commit = yield* writeFilesToScope(orgId, mainBranch, input.files, "agent", {
            landed: input.landed,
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
          const s = yield* requireStore(orgId, "undoRead");
          const scopeId = scopeForBranch(input.branch, mainBranch);
          const admitted = new Set<KinScopeId>([scopeId]);
          const currentText = yield* s
            .read({ orgId, scopeId, path: input.path }, admitted)
            .pipe(Effect.mapError(failStore(orgId, "undoRead")));
          if (currentText === undefined) return { _tag: "stale" as const };
          if (input.codingAgent !== undefined) {
            const parsed = yield* parseFrontMatter(orgId, input.path, currentText);
            yield* input.codingAgent.admit({
              head: { ...parsed.frontMatter, orgId, path: input.path },
              body: parsed.body,
            });
          }
          const currentHead = yield* memory.anchor(orgId, input.branch);
          if (currentHead !== input.commit) return { _tag: "stale" as const };

          const versions = yield* s
            .history({ orgId, scopeId, path: input.path }, admitted)
            .pipe(Effect.mapError(failStore(orgId, "undoHistory")));
          const latest = versions.at(-1);
          const previousSha = latest?.previousSha256 ?? null;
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
          const commit = yield* writeFilesToScope(
            orgId,
            input.branch,
            new Map([[input.path, restoredText]]),
            "person",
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
          yield* writeFilesToScope(orgId, mainBranch, new Map([[filePath, text]]), "system");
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
            if (parsed._tag === "Success" && endedBy(parsed.success.frontMatter, now)) {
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
          const leads = yield* sql<{ agentId: KinAgentId }>`SELECT agent_id AS "agentId"
            FROM kin_agents WHERE org_id = ${orgId} AND role = 'lead' AND retired_at IS NULL
            ORDER BY agent_id`.pipe(
            Effect.mapError(toPersistenceSqlError("MemoryWriter.stripQuotes")),
          );
          const branches = [mainBranch, ...leads.map((lead) => shadowBranch(lead.agentId))];

          for (const branch of branches) {
            const scopeId = scopeForBranch(branch, mainBranch);
            const admitted = new Set<KinScopeId>([scopeId]);
            const scopeSlots = yield* s
              .readScope(orgId, scopeId, admitted)
              .pipe(Effect.mapError(failStore(orgId, "stripQuotesRead")));
            if (scopeSlots.size === 0) continue;

            const fileMap = new Map<string, string>();
            for (const [file, slot] of scopeSlots) fileMap.set(file, slot.content);

            const stripped = yield* deletedQuotes(orgId, fileMap).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("MemoryWriter.stripQuotes")),
            );
            if (stripped.size === 0) continue;

            // Real hard erasure: scrub the deleted quote from every version in `ScopedMemoryStore`
            // so `collectBlobGarbage` reclaims the old blobs, then write the clean front matter.
            for (const [file, cleanText] of stripped) {
              const original = fileMap.get(file);
              if (original !== undefined) {
                const parsed = yield* parseFrontMatter(orgId, file, original, false, true).pipe(
                  Effect.option,
                );
                const quote = parsed._tag === "Some" ? parsed.value.frontMatter.quote : undefined;
                if (quote !== undefined && quote.length > 0) {
                  yield* s
                    .erase(
                      { orgId, scopeId, path: file },
                      { pattern: quote, by: "system", admitted },
                    )
                    .pipe(Effect.mapError(failStore(orgId, "stripQuotesErase")));
                }
              }
              yield* s
                .write(
                  { orgId, scopeId, path: file },
                  { content: cleanText, by: "system", admitted },
                )
                .pipe(Effect.mapError(failStore(orgId, "stripQuotesWrite")));
            }

            const previousHead = yield* memory.anchor(orgId, branch);
            const nextSlots = yield* readBranchSlots(orgId, branch);
            const nextHead = computeScopeHead(nextSlots);
            if (nextHead !== previousHead) {
              yield* memory.record(orgId, branch, previousHead, nextHead);
            }
          }
          yield* memory.rebuildCache(orgId).pipe(Effect.orElseSucceed(() => undefined));
        }),
      ),
    ),
  });
});

export const layer = Layer.effect(MemoryWriter, make).pipe(Layer.provide(MemoryCache.layer));
