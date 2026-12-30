import { agentWorkLimits } from "../agentWorkLimits.ts";
import { readContained } from "../containedFile.ts";
import { capText } from "../text.ts";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonTriggerId, type AvalonTriggerFireId } from "@t3tools/contracts/avalonTriggers";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { VcsProcess } from "../../vcs/VcsProcess.ts";
import { recordQualityEvent } from "../host/qualityDaily.ts";
import * as AvalonBudget from "../lead/AvalonBudget.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import {
  isAllowedMemoryPath as isCheckoutPath,
  isMemoryItemPath as isItemPath,
} from "../storage/ScopedMarkdownMemory.ts";
import { forgottenAmong } from "../memory/forgotten.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import {
  MEMORY_WRITE_FAILURE_WORDS,
  memoryWriteFailure,
  saveMemoryWriteFailure,
  type MemoryWriteFailure,
} from "../memory/writeFailure.ts";
import { readableFiles } from "../memory/quoteAccess.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as SecretScan from "../memory/secretScan.ts";
import { AvalonIssuedTokens } from "../mcp/AvalonIssuedTokens.ts";
import * as AvalonTriggerInbox from "../triggers/AvalonTriggerInbox.ts";
import * as AvalonTriggerStore from "../triggers/AvalonTriggerStore.ts";
import { classify, storedLabels, visibility } from "../memory/sensitivity.ts";
import { checkDream, DreamJson, HELD_BACK_STUB } from "./checkDream.ts";
import { keepLabels } from "./labels.ts";
import * as DreamSession from "./DreamSession.ts";
import {
  collectMaterial,
  type DreamMaterial,
  journalDate,
  journalEntries,
  materialFile,
  NO_MARKS,
} from "./material.ts";
import {
  DREAM_DRAIN_LIMIT,
  dreamFireWindow,
  dreamRetryPending,
  dreamRoutines,
  dreamSettings,
} from "./retryWindow.ts";

export class DreamRunnerError extends Schema.TaggedError<DreamRunnerError>()("DreamRunnerError", {
  orgId: AvalonOrgId,
  cause: Schema.Defect(),
}) {}

export type DreamOutcome =
  | {
      readonly _tag: "succeeded";
      readonly dreamId: string;
      readonly branch: string;
      readonly head: string;
      readonly dream: DreamJson;
      /** Items the checks left out of a night that landed, each with why. */
      readonly leftOut: ReadonlyArray<string>;
    }
  | {
      readonly _tag: "failed";
      readonly dreamId: string;
      readonly branch: string;
      readonly failures: ReadonlyArray<string>;
      readonly writeFailure?: MemoryWriteFailure;
    }
  | { readonly _tag: "cancelled"; readonly dreamId: string; readonly branch: string }
  | { readonly _tag: "busy" };

export class DreamRunner extends Context.Service<
  DreamRunner,
  {
    /** Keyed by `(orgId, ownerDate)`; a rerun replaces that night's branch. */
    readonly run: (
      orgId: AvalonOrgId,
      options: { readonly full: boolean; readonly ownerDate?: string },
    ) => Effect.Effect<DreamOutcome, DreamRunnerError>;
    readonly cancel: (orgId: AvalonOrgId) => Effect.Effect<boolean>;
    /** Consumes pending `dream` and `dream_full` fires; the scheduler tick calls this. */
    readonly drain: (orgId: AvalonOrgId) => Effect.Effect<void, DreamRunnerError>;
  }
>()("t3/avalon/dreaming/DreamRunner") {}

const scratch = ".avalon-dream";
const decodeModel = Schema.decodeUnknownEffect(Schema.fromJsonString(ModelSelection));
const decodeDream = Schema.decodeUnknownEffect(Schema.fromJsonString(DreamJson));
const encodeDream = Schema.encodeEffect(Schema.fromJsonString(DreamJson));
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const FAILED_NIGHTS_NOTICE = 3;
const DREAM_RETRY_AFTER_MS = 2 * 60 * 60 * 1000;
/**
 * The owner's choice: whether a night that read its material and landed nothing (no model ran,
 * or it changed nothing) counts that material as dreamed. Off, it is offered again next night.
 */
const EMPTY_DREAM_CONSUMES_MATERIAL = true;
/** The owner's choice: whether a dream may start once the day's budget is spent. Off, it waits. */
const DREAM_RUNS_ON_A_SPENT_BUDGET = false;
const emptyDream: DreamJson = { changes: [], merges: [], supersessions: [], contradictions: [] };
/** Where a failed night says why, a night that landed says what it left out. */
const leftOutLine = (leftOut: ReadonlyArray<string>) =>
  leftOut.length === 0 ? null : capText(leftOut.join("\n"), 4000);
const zoned = (ms: number, timeZone: string) => DateTime.makeZonedUnsafe(ms, { timeZone });

const extractPrompt = (input: {
  readonly orgId: string;
  readonly head: string;
  readonly full: boolean;
  readonly guide: string;
  readonly shared: ReadonlyArray<string>;
}) =>
  `You are Avalon Flow's nightly dream for organization ${input.orgId}. Your working directory is a scratch copy of the memory repository at main ${input.head}. Older material and items that say "Avalon" mean Avalon Flow, which was called Avalon until December 2026; leave their wording as it is.

Read ${scratch}/material.json. It lists every original since the last good dream${input.full ? ", plus every current item" : ""}. ${input.guide} Cite entries by their "ref".

1. Extract durable facts, meaning only what will still matter weeks from now and could not be cheaply found again: lasting facts about the company, clients, people and projects, how the owner wants things done, decisions with their reasons, and promises with their dates. Never make an item of a to-do, a follow-up minutes or hours away, where work stands or what someone is waiting for, anything readable again from a repo, PR or check, or small talk; one item holds one thing. Put them into item files under objectives/, commitments/, deferrals/, decisions/, people/, claims/ or relationships/, and fold journal/ entries. Merge duplicate items with trust agent or external and mark the replaced ones with invalid_at and superseded_by.
1b. Keep one relationship item per client with trust agent (kind relationship, links ["clients:3"] with its record id), from what was logged about that client, chats and work: who they are and who decides, how they like to work, what was promised and what annoyed them (with dates), the dynamic with us and why, and what they might want next. Never put to-dos, status, meeting dates, amounts owed or last contact in it. Revise yours as they change; what a person said about them stays in its own item, as rule 4 says. Commercial terms and what they are charged go in a second relationship item with sensitive true.
1c. Entries of kind edit show what a person changed in an agent's draft, before and after. When more than one shows the same kind of change to a draft's wording, not its facts, write it once, in one person item under people/, as that person's preference for drafts, with one of those entries as its source and its said_by and trust, and all of them in dream.json. It is kept as theirs, so it says only what the edits show and in how many, without names or details from them. Cite an edit entry for nothing else but a fact the person typed: its "changed" lists their words ("now") in place of the draft's ("was"). Write each fact the person typed (a rate, a date, a name) in one item with the entry's said_by and trust and quote = one whole "now", with that quote as the entire body. The rest of a draft is not a fact yet: no other item, a relationship one included, cites the edit.
2. Edit only item files and journal/. Never delete a file. Never edit rules.md or INDEX.md. Do not run git.
3. A new item, or one whose source changes, takes source = the material ref, and said_by and trust = that entry's saidBy and trust. When that entry is a chat message a person wrote, include quote = their exact words from it that say it; without a matching quote, it is saved as the dream's own note (trust agent). Never change an item's quote.
4. An item with trust owner or member holds what a person said: leave it exactly as it is, and never supersede, close or move it.${input.shared.length === 0 ? "" : ` The same goes for these, which the team already knows as they read: ${input.shared.join(", ")}.`} You may write your own item that cites it, as your own conclusion: source = its material ref, trust agent (external if that item's is), and no quote. The same goes for any item you make from another item, a reminder included.
5. Give every item you create or change, and every material entry marked "unlabelled", a front-matter line "sensitive: true" or "sensitive: false". true is for the owner alone: access (credentials, where they are kept, who holds them, how to get in); money and commercial terms (what a client is charged, what people or suppliers are paid, discounts, margins, bank and billing details); an arrangement with a client or partner the team isn't meant to know, such as a client lending the company their subscription; and anything the owner asked to keep private. false is ordinary company knowledge the team can know, such as project status. When unsure, true. Never change true to false, never remove the line, and an item you merge others into is true if any of them was. Leave shared_by and shared_from alone, and never edit an item that has shared_from.
6. Write ${scratch}/dream.json:
{"changes":[{"path":"...","sources":["ref"]}],"merges":[{"into":"id","from":["id"],"sources":["ref"]}],"supersessions":[{"id":"...","invalid_at":"...","superseded_by":"id","sources":["ref"]}],"contradictions":[{"items":["id"],"summary":"...","sources":["ref"]}]}
List every file you changed in "changes". Use empty arrays when there is nothing to report.`;

const resolvePrompt = `Read .avalon-dream/dream.json and .avalon-dream/material.json. For each entry in "contradictions", add either "resolution" (what memory should say, citing the material) or "question" (one question for the owner). Change nothing else in dream.json and edit no other file.`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const memory = yield* Memory.Memory;
  const notices = yield* Memory.MemoryRecoveryHooks;
  const writer = yield* Effect.serviceOption(Writer.MemoryWriter);
  const scanner = yield* SecretScan.AvalonSecretScan;
  const tokens = yield* AvalonIssuedTokens;
  const cache = yield* MemoryCache.MemoryCache;
  const session = yield* DreamSession.DreamSession;
  const budget = yield* AvalonBudget.AvalonBudget;
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  const store = yield* AvalonTriggerStore.AvalonTriggerStore;
  const ticks = yield* Scheduler.Scheduler;
  const vcs = yield* VcsProcess;
  const threads = yield* ThreadManagement.ThreadManagementService;
  /** One dream per org, reserved before its claim; `cancel` acts once it is claimed. `decided` marks whether the dream or `cancel` won. */
  const live = new Map<
    AvalonOrgId,
    { dreamId: string; signal: Deferred.Deferred<void>; claimed: boolean; decided: boolean }
  >();
  const recovered = new Set<AvalonOrgId>();
  const fail = (orgId: AvalonOrgId) =>
    Effect.mapError(
      (cause: unknown) =>
        new DreamRunnerError({
          orgId,
          cause: SqlError.isSqlError(cause) ? toPersistenceSqlError("DreamRunner")(cause) : cause,
        }),
    );

  const settings = (orgId: AvalonOrgId) =>
    dreamSettings(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(MemoryCache.MemoryCache, cache),
    );

  const newDreamId = Effect.fn("DreamRunner.newDreamId")(function* (ownerDate: string) {
    let suffix = "";
    for (let i = 0; i < 12; i++)
      suffix += "0123456789abcdefghjkmnpqrstvwxyz".charAt(yield* Random.nextIntBetween(0, 31));
    return `dream_${ownerDate.replaceAll("-", "")}_${suffix}`;
  });

  const claim = Effect.fn("DreamRunner.claim")(function* (
    orgId: AvalonOrgId,
    dreamId: string,
    ownerDate: string,
    full: boolean,
    source: "manual" | "scheduled",
  ) {
    const now = yield* Clock.currentTimeMillis;
    const branch = `dream/${ownerDate}`;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // The org's memory is one repo, so one lead's model dreams for all of them.
        const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
        if (lead === undefined) return yield* Effect.fail("No active agent for this organization");
        // The night before by its date, not by `material_until`: a clock set back can stamp a
        // later night's claim before an earlier one's.
        const [previous] = yield* sql<{
          until: number;
          seqs: string | null;
        }>`SELECT material_until AS until, material_until_seqs AS seqs FROM avalon_dream_runs
          WHERE org_id = ${orgId} AND status = 'succeeded' AND owner_date < ${ownerDate}
          ORDER BY owner_date DESC LIMIT 1`;
        const from = previous?.until ?? 0;
        const fromSeqs = previous === undefined ? NO_MARKS : previous.seqs;
        // Read in this transaction, so a message or doc version is either under these or after.
        const [snapshot] = yield* sql<{
          seqs: string;
        }>`SELECT json_object(
            'chats', json((SELECT json_group_object(chat_id, last_seq) FROM avalon_chats
              WHERE org_id = ${orgId})),
            'docs', json((SELECT json_group_object(record_id, version) FROM (
              SELECT record_id, MAX(version) AS version FROM avalon_doc_versions
              WHERE org_id = ${orgId} GROUP BY record_id)))) AS seqs`;
        const untilSeqs = snapshot?.seqs ?? NO_MARKS;
        const inserted = yield* sql`INSERT INTO avalon_dream_runs
          (org_id, owner_date, dream_id, full, status, branch, material_from, material_until,
            material_from_seqs, material_until_seqs, started_at)
          VALUES (${orgId}, ${ownerDate}, ${dreamId}, ${full ? 1 : 0}, 'running', ${branch}, ${from}, ${now},
            ${fromSeqs}, ${untilSeqs}, ${now})
          ON CONFLICT DO NOTHING RETURNING dream_id`;
        const replaced =
          inserted.length > 0
            ? inserted
            : yield* sql`UPDATE avalon_dream_runs SET dream_id = ${dreamId}, full = ${full ? 1 : 0},
                status = 'running', branch = ${branch}, base_head = NULL, head = NULL,
                material_from = ${from}, material_until = ${now}, material_from_seqs = ${fromSeqs},
                material_until_seqs = ${untilSeqs}, thread_id = NULL, dream_json = NULL,
                failure = NULL, started_at = ${now}, ended_at = NULL
              WHERE org_id = ${orgId} AND owner_date = ${ownerDate} AND status <> 'running'
                AND (${source} = 'manual' OR status <> 'succeeded')
              RETURNING dream_id`;
        if (replaced.length === 0) return undefined;
        return {
          dreamId,
          branch,
          from,
          until: now,
          marks: { from: fromSeqs, until: untilSeqs },
          owner: lead.ownerPersonId,
          model: yield* decodeModel(lead.model),
        };
      }),
    );
  });

  const reportFailedStreak = Effect.fn("DreamRunner.reportFailedStreak")(function* (
    orgId: AvalonOrgId,
    ownerDate: string,
    branch: string,
  ) {
    const recent = yield* sql<{
      status: string;
      ownerDate: string;
    }>`SELECT status, owner_date AS "ownerDate"
      FROM avalon_dream_runs WHERE org_id = ${orgId} AND status IN ('failed', 'succeeded')
      ORDER BY owner_date DESC LIMIT ${FAILED_NIGHTS_NOTICE + 1}`;
    if (recent[0]?.ownerDate !== ownerDate) return;
    const streak = recent.findIndex((row) => row.status !== "failed");
    if ((streak === -1 ? recent.length : streak) === FAILED_NIGHTS_NOTICE)
      yield* notices.notify({ orgId, branch, reason: "Dream failed three nights in a row" });
  });

  const cleanupBranch = Effect.fn("DreamRunner.cleanupBranch")(function* (
    orgId: AvalonOrgId,
    branch: string,
  ) {
    if (Option.isSome(writer))
      yield* writer.value
        .deleteDreamBranch(orgId, branch)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logError("Avalon dream branch cleanup failed", { orgId, branch, cause }),
          ),
        );
  });

  const recordSettlement = (orgId: AvalonOrgId, ok: boolean, landed: number, dropped: number) =>
    recordQualityEvent(orgId, "dream_settled", ok, { landed, dropped }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );

  const settle = Effect.fn("DreamRunner.settle")(function* (
    orgId: AvalonOrgId,
    dreamId: string,
    branch: string,
    outcome: DreamOutcome,
  ) {
    const now = yield* Clock.currentTimeMillis;
    // A landed dream was settled in the transaction that landed it.
    if (outcome._tag === "succeeded") {
      const consume = EMPTY_DREAM_CONSUMES_MATERIAL && outcome.leftOut.length === 0;
      const settled =
        yield* sql`UPDATE avalon_dream_runs SET status = 'succeeded', head = ${outcome.head},
        dream_json = ${yield* encodeDream(outcome.dream)}, ended_at = ${now},
        failure = ${leftOutLine(outcome.leftOut)},
        material_until = ${consume ? sql`material_until` : sql`material_from`},
        material_until_seqs = ${consume ? sql`material_until_seqs` : sql`material_from_seqs`}
        WHERE org_id = ${orgId} AND dream_id = ${dreamId} AND status = 'running' RETURNING dream_id`;
      if (settled.length > 0) yield* recordSettlement(orgId, true, 0, outcome.leftOut.length);
      return;
    }
    const failure =
      outcome._tag !== "failed"
        ? "Cancelled"
        : outcome.writeFailure === undefined
          ? capText(outcome.failures.join("\n"), 4000)
          : saveMemoryWriteFailure(outcome.writeFailure);
    yield* cleanupBranch(orgId, branch);
    const [run] = yield* sql<{
      ownerDate: string;
    }>`UPDATE avalon_dream_runs SET status = ${outcome._tag === "failed" ? "failed" : "cancelled"},
      failure = ${failure}, ended_at = ${now}
      WHERE org_id = ${orgId} AND dream_id = ${dreamId} AND status = 'running'
      RETURNING owner_date AS "ownerDate"`;
    if (run !== undefined) yield* recordSettlement(orgId, false, 0, 0);
    if (outcome._tag !== "failed") return;
    yield* Effect.logWarning("Avalon dream failed; it retries its material", {
      orgId,
      dreamId,
      failure,
    });
    if (
      run !== undefined &&
      !(yield* dreamRetryPending(orgId, { ...run, status: "failed" }, now).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      yield* reportFailedStreak(orgId, run.ownerDate, branch);
  });

  const checkScratchParent = Effect.fn("DreamRunner.checkScratchParent")(function* (
    dreams: string,
  ) {
    if ((yield* fs.realPath(dreams)) !== dreams)
      return yield* Effect.die(new Error("The dreams folder is not a real directory"));
  });

  const removeCheckout = Effect.fn("DreamRunner.removeCheckout")(
    function* (root: string) {
      const parent = path.dirname(root);
      if (!(yield* fs.exists(parent))) return;
      yield* checkScratchParent(parent);
      yield* fs.remove(root, { recursive: true, force: true });
    },
    Effect.ignoreCause({ log: true }),
  );

  const acquireCheckout = Effect.fn("DreamRunner.acquireCheckout")(function* (
    orgId: AvalonOrgId,
    dreamId: string,
  ) {
    const { writer } = yield* memory.checkoutPaths(orgId);
    yield* fs.makeDirectory(path.dirname(writer), { recursive: true });
    const dreams = path.join(yield* fs.realPath(path.dirname(writer)), "dreams");
    yield* fs.makeDirectory(dreams, { recursive: true });
    yield* checkScratchParent(dreams);
    const root = path.join(dreams, dreamId);
    return yield* Effect.acquireRelease(
      fs.makeDirectory(root).pipe(Effect.as(root)),
      removeCheckout,
    );
  });

  const prepareCheckout = Effect.fn("DreamRunner.prepareCheckout")(function* (
    root: string,
    files: ReadonlyMap<string, Buffer>,
    material: DreamMaterial,
  ) {
    yield* fs.makeDirectory(path.join(root, scratch));
    for (const [relative, bytes] of files) {
      const target = path.join(root, relative);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.writeFile(target, bytes);
    }
    // Scratch sits inside other repos (in dev, the t3code worktree); stray `git` hits this one.
    yield* vcs.run({
      operation: "DreamRunner.scratchRepo",
      command: "git",
      cwd: root,
      args: ["init", "--quiet", "--", root],
      env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TEMPLATE_DIR: "" },
    });
    const file = materialFile(material);
    yield* fs.writeFileString(path.join(root, scratch, "material.json"), file.text);
    return file.guide;
  });

  const readCheckout = Effect.fn("DreamRunner.readCheckout")(function* (root: string) {
    // Walked from the server's own folder above `dreams`, never following a link on the way.
    const allowedRoots = [
      { kind: "agent" as const, path: root, trustedParent: path.dirname(path.dirname(root)) },
    ];
    const tree = new Map<string, string>();
    const special: Array<string> = [];
    for (const relative of (yield* fs.readDirectory(root, { recursive: true })).toSorted()) {
      const normalized = relative.split(path.sep).join("/");
      if ([scratch, ".git"].some((dir) => normalized === dir || normalized.startsWith(`${dir}/`)))
        continue;
      const fullPath = path.join(root, relative);
      const info = yield* fs.lstat(fullPath);
      if (info.type === "Directory") continue;
      if (info.type !== "File" || (Option.isSome(info.nlink) && info.nlink.value > 1)) {
        special.push(normalized);
        continue;
      }
      const read = yield* readContained(fullPath, { allowedRoots });
      if (read._tag === "refused") {
        special.push(normalized);
        continue;
      }
      tree.set(normalized, Buffer.from(read.bytes).toString("utf8"));
    }
    const dreamPath = path.join(root, scratch, "dream.json");
    const dreamRead = yield* readContained(dreamPath, { allowedRoots });
    let dreamJson: string | undefined;
    if (dreamRead._tag === "ok") {
      dreamJson = Buffer.from(dreamRead.bytes).toString("utf8");
    } else if (dreamRead.code !== "not_found") {
      special.push(`${scratch}/dream.json`);
    }
    return { tree, special, dreamJson };
  });

  /** A dream turn spends from the day's budget as a wake-up does; a failed read only logs. */
  const charge = Effect.fn("DreamRunner.charge")(
    function* (orgId: AvalonOrgId, threadId: ThreadId) {
      const { providerTurns } = yield* threads.getThreadRecords(threadId, ["providerTurns"]);
      const ran = providerTurns.filter(
        (turn) => turn.startedAt !== null && turn.runAttemptId !== null,
      );
      const run =
        Option.isNone(providerRegistry) || ran.length === 0
          ? undefined
          : yield* threads.getThreadRecords(threadId, ["runs"], { latestRunLimit: 1 }).pipe(
              Effect.map(({ runs }) => runs[0]),
              Effect.catch(() =>
                Effect.logDebug("Avalon dream plan route unavailable").pipe(Effect.as(undefined)),
              ),
            );
      const usedRun =
        run && ran.some((turn) => turn.runAttemptId === run.activeAttemptId) ? run : undefined;
      const chargeDream = budget.chargeDream({
        orgId,
        threadId,
        ...(usedRun === undefined
          ? {}
          : {
              planRoute: {
                instanceId: usedRun.providerInstanceId,
                model: usedRun.modelSelection.model,
              },
            }),
        usage: providerTurns.map((turn) => ({
          providerTurnId: turn.id,
          ...(turn.turnTokenUsage === undefined ? {} : { turnTokenUsage: turn.turnTokenUsage }),
          ...(turn.tokenUsage === undefined ? {} : { tokenUsage: turn.tokenUsage }),
          usedTokens: turn.tokenUsage?.usedTokens,
        })),
      });
      yield* Option.isSome(providerRegistry)
        ? chargeDream.pipe(Effect.provideService(ProviderRegistry, providerRegistry.value))
        : chargeDream;
    },
    (effect, orgId, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't charge a dream turn", { orgId, threadId, cause }),
        ),
      ),
  );

  const dream = Effect.fn("DreamRunner.dream")(function* (
    orgId: AvalonOrgId,
    claimed: NonNullable<Effect.Success<ReturnType<typeof claim>>>,
    ownerDate: string,
    full: boolean,
    timeZone: string,
    decide: Effect.Effect<boolean>,
  ) {
    const { dreamId, branch } = claimed;
    const failed = (failures: ReadonlyArray<string>): DreamOutcome => ({
      _tag: "failed",
      dreamId,
      branch,
      failures,
    });
    const paused = isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const pausedFailure = "Avalon Flow was paused during the dream";
    if (Option.isNone(writer)) return failed(["The memory writer is not available"]);
    yield* writer.value.reconcileSharing(orgId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon nightly pass could not reconcile retired memory's sharing", {
          orgId,
          cause,
        }),
      ),
    );
    const base = yield* writer.value.dreamBase(orgId);
    yield* sql`UPDATE avalon_dream_runs SET base_head = ${base.head}
      WHERE org_id = ${orgId} AND dream_id = ${dreamId} AND status = 'running' RETURNING dream_id`;
    // `stored` is checked against and committed from, never shown: the model reads memory as
    // the owner may with their own tools, without a quote of a message they can no longer open.
    const stored = new Map(
      [...base.files]
        .filter(([file]) => isCheckoutPath(file))
        .map(([file, bytes]) => [file, bytes.toString("utf8")]),
    );
    const hidden = yield* readableFiles(
      orgId,
      claimed.owner,
      [...stored].map(([file, text]) => ({ path: file, text })),
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    // Stamped items and marked turns' journal entries stay out of `material.json` and the checkout
    // so the dream never reads, quotes, or launders them; content-free stubs hold their paths.
    const outsideItems = new Set(
      (yield* sql<{ itemId: string }>`SELECT item_id AS "itemId" FROM avalon_memory_labels
        WHERE org_id = ${orgId} AND outside_source IS NOT NULL`).map((row) => row.itemId),
    );
    const outsideWakeups = new Set(
      (yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
        FROM avalon_wakeup_outside_reads WHERE org_id = ${orgId}`).map((row) => row.wakeupId),
    );
    const itemHeads = [];
    for (const [file, text] of stored) {
      if (!isItemPath(file)) continue;
      const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.option);
      if (parsed._tag === "Some") itemHeads.push({ ...parsed.value.frontMatter, path: file });
    }
    const gone = yield* forgottenAmong(orgId, itemHeads).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const forgotten = new Set(gone.values().map((head) => head.id));
    /** The messages they came from: read again, the night would save the same fact anew. */
    const forgottenSources = new Set(gone.values().map((head) => head.source));
    const outsidePaths = new Set<string>();
    const heldBack = new Set<string>();
    const maskedJournals = new Map<string, string>();
    for (const [file, text] of stored) {
      if (isItemPath(file)) {
        const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.option);
        // One private to one person, or forgotten, is held back the same way: never read.
        if (
          parsed._tag === "Some" &&
          (outsideItems.has(parsed.value.frontMatter.id) ||
            forgotten.has(parsed.value.frontMatter.id) ||
            parsed.value.frontMatter.private_to !== undefined)
        ) {
          outsidePaths.add(file);
          heldBack.add(file);
        }
        continue;
      }
      if (outsideWakeups.size > 0 && journalDate(file) !== undefined) {
        const parts = journalEntries(text);
        if (
          parts.some((part) => part.wakeupId !== undefined && outsideWakeups.has(part.wakeupId))
        ) {
          heldBack.add(file);
          const clean = parts
            .filter((part) => part.wakeupId === undefined || !outsideWakeups.has(part.wakeupId))
            .map((part) => part.text)
            .join("\n");
          maskedJournals.set(file, clean.trim() === "" ? HELD_BACK_STUB : clean);
        }
      }
    }
    const filterIndex = (text: string) =>
      outsidePaths.size === 0
        ? text
        : text
            .split("\n")
            .filter(
              (line) =>
                ![...outsidePaths].some(
                  (file) => line.endsWith(`(${file})`) || line.includes(`(${file}) `),
                ),
            )
            .join("\n");
    const checkoutText = (file: string, raw: string) => {
      if (outsidePaths.has(file)) return HELD_BACK_STUB;
      const maskedJournal = maskedJournals.get(file);
      if (maskedJournal !== undefined) return maskedJournal;
      const visible = hidden.get(file) ?? raw;
      return file === "INDEX.md" ? filterIndex(visible) : visible;
    };
    const shown = new Map([...stored].map(([file, text]) => [file, checkoutText(file, text)]));
    const files = new Map(
      [...base.files]
        .filter(([file]) => isCheckoutPath(file))
        .map(([file, bytes]) => {
          const text = checkoutText(file, bytes.toString("utf8"));
          return [file, Buffer.from(text)];
        }),
    );
    const labels = yield* storedLabels(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    // Reworded, a note would stop reaching the team, and nothing asks the owner again.
    const shared = new Set<string>();
    for (const [file, text] of stored) {
      if (labels.shared.size === 0 || outsidePaths.has(file) || !isItemPath(file)) continue;
      const parsed = yield* parseFrontMatter(orgId, file, text).pipe(Effect.option);
      if (parsed._tag === "None") continue;
      const { frontMatter: head, body } = parsed.value;
      if (visibility({ head, body }, labels) === "team") shared.add(file);
    }
    const collected = yield* collectMaterial({
      orgId,
      from: claimed.from,
      until: claimed.until,
      marks: claimed.marks,
      full,
      timeZone,
      files: shown,
      classified: new Set(labels.classified.keys()),
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const material = {
      ...collected,
      entries: collected.entries.filter((entry) => !forgottenSources.has(entry.ref)),
    };
    // Current items alone are not new: with no original since the last good night, no model runs,
    // unless some item is still unlabelled.
    if (!material.entries.some((entry) => entry.kind !== "item" || entry.unlabelled === true)) {
      yield* Effect.logInfo("Avalon dream skipped: nothing new", { orgId, dreamId });
      return {
        _tag: "succeeded",
        dreamId,
        branch,
        head: base.head,
        dream: emptyDream,
        leftOut: [],
      } satisfies DreamOutcome;
    }
    return yield* Effect.gen(function* () {
      const root = yield* acquireCheckout(orgId, dreamId);
      const guide = yield* prepareCheckout(root, files, material);
      const turn = Effect.fn("DreamRunner.turn")(function* (
        name: "extract" | "resolve",
        model: ModelSelection,
        text: string,
      ) {
        if (yield* paused) return "paused";
        // Recorded before the turn starts, so the stop switch's fan-out can interrupt it.
        yield* sql`UPDATE avalon_dream_runs SET thread_id = ${DreamSession.dreamThreadId(dreamId, name)}
          WHERE org_id = ${orgId} AND dream_id = ${dreamId} AND status = 'running' RETURNING dream_id`;
        const result = yield* session
          .run({
            orgId,
            dreamId,
            turn: name,
            workspaceRoot: root,
            model,
            text,
          })
          .pipe(Effect.ensuring(charge(orgId, DreamSession.dreamThreadId(dreamId, name))));
        return (yield* paused) ? "paused" : result.status;
      });
      const extracted = yield* turn(
        "extract",
        claimed.model,
        extractPrompt({ orgId, head: base.head, full, guide, shared: [...shared] }),
      );
      if (extracted === "paused") return failed([pausedFailure]);
      if (extracted !== "completed") return failed([`The dream session ${extracted}`]);
      let checkout = yield* readCheckout(root);
      const draft =
        checkout.dreamJson === undefined
          ? undefined
          : yield* decodeDream(checkout.dreamJson).pipe(Effect.option);
      if (
        draft?._tag === "Some" &&
        draft.value.contradictions.some((entry) => !entry.resolution && !entry.question)
      ) {
        const resolved = yield* turn("resolve", claimed.model, resolvePrompt);
        if (resolved === "paused") return failed([pausedFailure]);
        if (resolved !== "completed") return failed([`The contradiction session ${resolved}`]);
        checkout = yield* readCheckout(root);
      }
      const checked = yield* checkDream({
        orgId,
        base: shown,
        stored,
        tree: checkout.tree,
        special: checkout.special,
        dreamJson: checkout.dreamJson,
        material: material.entries,
        requireResolutions: true,
        heldBack,
        shared,
      });
      const { changes, classified } = yield* keepLabels({
        orgId,
        base: stored,
        tree: checked.committed,
        changes: checked.changes,
        merges: checked.dream?.merges ?? [],
        labels,
        cited: checked.dream?.changes ?? [],
        privateRefs: new Set(
          material.entries.flatMap((entry) => (entry.sensitive === true ? [entry.ref] : [])),
        ),
      });
      // Scan the original output too: even a discarded item must fail the night for secrets.
      const outputs = [...changes];
      for (const [path, text] of checkout.tree)
        if (shown.get(path) !== text && changes.get(path) !== text) outputs.push([path, text]);
      const findings = yield* scanner.scan({
        orgId,
        files: [
          ...outputs.map(([file, text]) => ({
            path: file,
            content: new TextEncoder().encode(text),
          })),
          ...(checkout.dreamJson === undefined
            ? []
            : [
                {
                  path: `${scratch}/dream.json`,
                  content: new TextEncoder().encode(checkout.dreamJson),
                },
              ]),
        ],
      });
      let credential = false;
      for (const text of [...outputs.map(([, text]) => text), checkout.dreamJson ?? ""])
        if (yield* tokens.containsIssuedToken(text)) credential = true;
      const failures = [
        ...checked.failures,
        ...(findings.length > 0 ? [`The secret scan found ${findings.length} findings`] : []),
        ...(credential ? ["The dream output contains a live T3 credential"] : []),
      ];
      if (failures.length > 0 || checked.dream === undefined) return failed(failures);
      if (checked.leftOut.length > 0)
        yield* Effect.logWarning("Avalon dream left items out", {
          orgId,
          dreamId,
          leftOut: checked.leftOut,
        });
      if (changes.size > 0)
        yield* writer.value.commitDream(orgId, {
          branch,
          base: base.head,
          files: changes,
          message: `avalon(dream): ${ownerDate}\n\nAvalon-Dream: ${dreamId}\nMaterial-Until: ${iso(claimed.until)}\n`,
        });
      // A pause during the checks or the push fails the dream, and settling deletes its branch.
      if (yield* paused) return failed([pausedFailure]);
      // Who may know each item is kept before it lands.
      yield* classify(orgId, classified).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(AvalonRefreshObserver, refresh),
      );
      if (changes.size === 0)
        return {
          _tag: "succeeded",
          dreamId,
          branch,
          head: base.head,
          dream: checked.dream,
          leftOut: checked.leftOut,
        } satisfies DreamOutcome;
      // From here a cancel loses: memory lands as a wake-up's does, and the run is settled
      // in the transaction that records it, so its material counts as dreamed only once landed.
      if (!(yield* decide)) return yield* Effect.never;
      const dreamText = yield* encodeDream(checked.dream);
      const landed = yield* writer.value
        .landDream(orgId, {
          base: base.head,
          files: changes,
          message: `avalon(dream): ${ownerDate}\n\nAvalon-Dream: ${dreamId}\nMaterial-Until: ${iso(claimed.until)}\n`,
          landed: Effect.fn("DreamRunner.landed")(
            function* (head: string) {
              const now = yield* Clock.currentTimeMillis;
              const rows =
                yield* sql`UPDATE avalon_dream_runs SET status = 'succeeded', head = ${head},
                dream_json = ${dreamText}, ended_at = ${now}, failure = ${leftOutLine(checked.leftOut)}
              WHERE org_id = ${orgId} AND dream_id = ${dreamId} AND status = 'running'
              RETURNING dream_id`;
              if (rows.length !== 1)
                return yield* Effect.die(new Error("The dream run ended before it landed"));
            },
            Effect.mapError(toPersistenceSqlError("DreamRunner.landed")),
          ),
        })
        .pipe(
          Effect.tap(() =>
            recordSettlement(
              orgId,
              true,
              [...changes.keys()].filter(isItemPath).length,
              checked.leftOut.length,
            ),
          ),
          Effect.tap(() => cleanupBranch(orgId, branch)),
          Effect.uninterruptible,
        );
      return {
        _tag: "succeeded",
        dreamId,
        branch,
        head: landed.commit,
        dream: checked.dream,
        leftOut: checked.leftOut,
      } satisfies DreamOutcome;
    }).pipe(Effect.scoped);
  });

  const attempt = Effect.fn("DreamRunner.attempt")(function* (
    orgId: AvalonOrgId,
    claimed: NonNullable<Effect.Success<ReturnType<typeof claim>>>,
    slot: { readonly signal: Deferred.Deferred<void>; decided: boolean },
    ownerDate: string,
    full: boolean,
    timeZone: string,
  ) {
    const { dreamId, branch } = claimed;
    const cancelled: DreamOutcome = { _tag: "cancelled", dreamId, branch };
    let landing = false;
    const decide = Effect.sync(() => {
      if (slot.decided) return false;
      slot.decided = landing = true;
      return true;
    });
    const outcome = yield* Effect.raceFirst(
      dream(orgId, claimed, ownerDate, full, timeZone, decide).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => {
            const error = Cause.squash(cause);
            const writeFailure = memoryWriteFailure(error);
            return Effect.logWarning("Avalon dream failed", { orgId, dreamId, cause }).pipe(
              Effect.as<DreamOutcome>({
                _tag: "failed",
                dreamId,
                branch,
                ...(writeFailure === undefined ? {} : { writeFailure }),
                failures: [
                  writeFailure !== undefined
                    ? MEMORY_WRITE_FAILURE_WORDS[writeFailure]
                    : error instanceof Error
                      ? `${error.name}: ${error.message}`
                      : "The dream failed",
                ],
              }),
            );
          },
        ),
        Effect.flatMap((outcome) => {
          if (slot.decided && !landing) return Effect.never;
          slot.decided = true;
          return Effect.succeed(outcome);
        }),
      ),
      Deferred.await(slot.signal).pipe(Effect.as(cancelled)),
    ).pipe(
      Effect.onInterrupt(() =>
        settle(orgId, dreamId, branch, cancelled).pipe(Effect.ignore, Effect.uninterruptible),
      ),
    );
    yield* settle(orgId, dreamId, branch, outcome).pipe(Effect.uninterruptible);
    return outcome;
  });

  const run = Effect.fn("DreamRunner.run")(
    function* (
      orgId: AvalonOrgId,
      options: { readonly full: boolean; readonly ownerDate?: string },
      source: "manual" | "scheduled" = "manual",
    ) {
      const { timeZone } = yield* NodeSqliteClient.readOnly(settings(orgId));
      const ownerDate =
        options.ownerDate ??
        DateTime.formatIsoDate(zoned(yield* Clock.currentTimeMillis, timeZone));
      const dreamId = yield* newDreamId(ownerDate);
      if (live.has(orgId)) return { _tag: "busy" } satisfies DreamOutcome;
      const slot = { dreamId, signal: Deferred.makeUnsafe<void>(), claimed: false, decided: false };
      live.set(orgId, slot);
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          // Recover any stale `running` row left by a crash or interrupted claim before claiming,
          // so manual or direct `run` calls never wedge permanently on `busy` waiting for `drain`.
          yield* restore(recoverStale(orgId));
          const claimed = yield* restore(claim(orgId, dreamId, ownerDate, options.full, source));
          if (claimed === undefined) return { _tag: "busy" } satisfies DreamOutcome;
          slot.claimed = true;
          return yield* restore(
            attempt(orgId, claimed, slot, ownerDate, options.full, timeZone),
          ).pipe(
            Effect.onInterrupt(() =>
              settle(orgId, claimed.dreamId, claimed.branch, {
                _tag: "cancelled",
                dreamId: claimed.dreamId,
                branch: claimed.branch,
              }).pipe(Effect.ignore),
            ),
          );
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (live.get(orgId) === slot) live.delete(orgId);
          }),
        ),
      );
    },
    (effect, orgId) => effect.pipe(fail(orgId)),
  );

  const recoverStale = Effect.fn("DreamRunner.recoverStale")(function* (orgId: AvalonOrgId) {
    const rows = yield* NodeSqliteClient.readOnly(
      sql<{
        dreamId: string;
        branch: string;
      }>`SELECT dream_id AS "dreamId", branch FROM avalon_dream_runs
        WHERE org_id = ${orgId} AND status = 'running' ORDER BY started_at, dream_id`,
    );
    const removeRecordedCheckout = Effect.fn("DreamRunner.removeRecordedCheckout")(
      function* (dreamId: string) {
        if (!/^dream_[0-9]{8}_[0-9a-hjkmnp-tv-z]{12}$/.test(dreamId)) return;
        const { writer } = yield* memory.checkoutPaths(orgId);
        const parent = path.dirname(writer);
        if (!(yield* fs.exists(parent))) return;
        yield* removeCheckout(path.join(yield* fs.realPath(parent), "dreams", dreamId));
      },
      Effect.ignoreCause({ log: true }),
    );
    for (const row of rows) {
      if (live.get(orgId)?.dreamId === row.dreamId) continue;
      yield* settle(orgId, row.dreamId, row.branch, {
        _tag: "failed",
        dreamId: row.dreamId,
        branch: row.branch,
        failures: ["The server restarted during the dream"],
      });
      if (recovered.has(orgId)) yield* removeRecordedCheckout(row.dreamId);
    }
    if (recovered.has(orgId)) return;
    const finished = yield* NodeSqliteClient.readOnly(
      sql<{
        dreamId: string;
      }>`SELECT dream_id AS "dreamId" FROM avalon_dream_runs
        WHERE org_id = ${orgId} AND status <> 'running' ORDER BY started_at, dream_id`,
    );
    for (const row of finished) yield* removeRecordedCheckout(row.dreamId);
    recovered.add(orgId);
  });

  const ensureTriggers = Effect.fn("DreamRunner.ensureTriggers")(function* (orgId: AvalonOrgId) {
    const active = yield* NodeSqliteClient.readOnly(
      sql`SELECT 1 FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        WHERE l.org_id = ${orgId} AND a.retired_at IS NULL ORDER BY l.agent_id LIMIT 1`,
    );
    const enabled = active.length > 0 && Option.isSome(writer);
    let config: Effect.Success<ReturnType<typeof settings>> | undefined;
    const now = yield* Clock.currentTimeMillis;
    for (const routine of dreamRoutines) {
      const id = AvalonTriggerId.make(`routine:${routine}`);
      const existing = yield* store.get(orgId, id);
      if (existing !== undefined && existing.enabled === enabled) continue;
      config ??= yield* NodeSqliteClient.readOnly(settings(orgId));
      const schedule =
        routine === "dream"
          ? { type: "fixed_time" as const, timeOfDay: config.dream }
          : {
              type: "fixed_time" as const,
              timeOfDay: config.dream,
              weekdays: [config.fullRebuildWeekday],
            };
      const next = enabled ? nextScheduledRunAt(schedule, zoned(now, config.timeZone)) : null;
      yield* store.put({
        id,
        orgId,
        subject: { type: "routine", routine },
        schedule,
        timeZone: config.timeZone,
        enabled,
        nextRunAt: next === null ? null : DateTime.formatIso(next),
        createdAt: existing?.createdAt ?? iso(now),
        updatedAt: iso(Math.max(now, Date.parse(existing?.updatedAt ?? iso(now)))),
      });
    }
  });

  const drain = Effect.fn("DreamRunner.drain")(
    function* (orgId: AvalonOrgId) {
      yield* recoverStale(orgId);
      const pending = yield* inbox.listPending(orgId, DREAM_DRAIN_LIMIT, dreamRoutines);
      if (pending.length === 0) return;
      const config = yield* NodeSqliteClient.readOnly(settings(orgId));
      const limited = yield* agentWorkLimits;
      for (const fire of pending.toSorted(
        (a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || (a.fireId < b.fireId ? -1 : 1),
      )) {
        const window = dreamFireWindow(fire, config);
        if (window === undefined) continue;
        const consume = (fireId: AvalonTriggerFireId) => inbox.markConsumed(orgId, [fireId]);
        if (window.suppressed) {
          yield* consume(fire.fireId);
          continue;
        }
        const { ownerDate, cutoff, full } = window;
        const now = yield* Clock.currentTimeMillis;
        const [previous] = yield* NodeSqliteClient.readOnly(
          sql<{ status: string; endedAt: number | null; branch: string }>`
            SELECT status, ended_at AS "endedAt", branch FROM avalon_dream_runs
            WHERE org_id = ${orgId} AND owner_date = ${ownerDate}`,
        );
        // Landing commits before inbox consumption, so a restart can deliver a finished night.
        if (previous?.status === "succeeded") {
          yield* consume(fire.fireId);
          continue;
        }
        if (limited && now >= cutoff) {
          yield* Effect.logInfo("Avalon dream skipped: past 08:00 owner time", {
            orgId,
            fireId: fire.fireId,
          });
          yield* consume(fire.fireId);
          if (
            previous?.status === "failed" &&
            previous.endedAt !== null &&
            previous.endedAt < cutoff
          )
            yield* reportFailedStreak(orgId, ownerDate, previous.branch);
          continue;
        }
        if (
          previous?.status === "failed" &&
          previous.endedAt !== null &&
          now < previous.endedAt + DREAM_RETRY_AFTER_MS
        )
          continue;
        if (
          yield* NodeSqliteClient.readOnly(
            isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          )
        )
          continue;
        if (!DREAM_RUNS_ON_A_SPENT_BUDGET && !(yield* budget.admit(orgId, "P4")).allowed) continue;
        const outcome = yield* run(orgId, { full, ownerDate }, "scheduled");
        if (outcome._tag === "busy" || outcome._tag === "failed") continue;
        yield* consume(fire.fireId);
      }
    },
    (effect, orgId) => effect.pipe(fail(orgId)),
  );

  if (Option.isSome(writer))
    yield* ticks.register(
      "avalon-dreams",
      Effect.gen(function* () {
        // Scheduler maintenance scans organizations read-only first; writes happen only when work is due.
        const orgs = yield* NodeSqliteClient.readOnly(
          sql<{
            orgId: string;
          }>`SELECT DISTINCT org_id AS "orgId" FROM avalon_leads ORDER BY org_id`,
        );
        for (const row of orgs) {
          const orgId = AvalonOrgId.make(row.orgId);
          yield* Effect.gen(function* () {
            yield* ensureTriggers(orgId).pipe(fail(orgId));
            yield* drain(orgId);
          }).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Avalon dream tick failed", { orgId, cause }),
            ),
          );
        }
      }).pipe(Effect.catch((cause) => Effect.logWarning("Avalon dream scan failed", { cause }))),
    );

  return DreamRunner.of({
    run,
    cancel: Effect.fn("DreamRunner.cancel")(function* (orgId) {
      const slot = live.get(orgId);
      if (slot === undefined || !slot.claimed || slot.decided) return false;
      slot.decided = true;
      return yield* Deferred.succeed(slot.signal, undefined);
    }),
    drain,
  });
});

export const layer = Layer.effect(DreamRunner, make);
