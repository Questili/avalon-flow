import {
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWaitingId,
  STORED_ID,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ProcessRunError, ProcessRunOutput } from "../processRunner.ts";
import { dreamRetryPending } from "./dreaming/retryWindow.ts";
import { ownerPrivateChat } from "./chat/ownerPrivateChat.ts";
import * as Repository from "./chat/AvalonChatRepository.ts";
import * as Chat from "./chat/AvalonChatServiceKey.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./lead/orgLeads.ts";
import { DAY_MS, HOUR_MS } from "./durations.ts";
import * as Status from "./host/statusRows.ts";
import { memoryAction, recordNightlyMemory } from "./host/memoryStatus.ts";
import { accessSql } from "./people/AvalonAccess.ts";
import { personHoldNow } from "./triggers/quietHold.ts";
import {
  MEMORY_WRITE_FAILURE_WORDS,
  savedMemoryWriteFailure,
  savedSilentMemoryWriteFailure,
} from "./memory/writeFailure.ts";

/** Written by ops/avalon/host/backup.sh into the server's state directory after every run. */
export const BACKUP_STATUS_FILE = "avalon-backup-status.json";

const STALE_AFTER = 36 * HOUR_MS;

const BackupStatus = Schema.fromJsonString(
  Schema.Struct({
    ok: Schema.Boolean,
    lastGoodAt: Schema.NullOr(Schema.Number),
    error: Schema.String,
    ranAt: Schema.optional(Schema.NullOr(Schema.Number)),
  }),
);
const decodeStatus = Schema.decodeUnknownOption(BackupStatus);
const statusOf = (statusFile: string | undefined) =>
  statusFile === undefined ? Option.none() : decodeStatus(statusFile);
/** What `backup.sh` last recorded, as Settings › Avalon's computer shows it. */
export const backupRecord = statusOf;

const encodeStatus = Schema.encodeSync(BackupStatus);
/**
 * `backup.sh` records every run it gets to, so a run asked for at `askedAt` that left no newer
 * record never reached it: the record to write in its place, keeping the last good time, so
 * Settings shows the failure where the owner asked. `undefined` when the script recorded it.
 */
export const unrecordedRun = (
  statusFile: string | undefined,
  askedAt: number,
  now: number,
  error: string,
) => {
  const status = Option.getOrUndefined(statusOf(statusFile));
  if (status?.ranAt != null && status.ranAt >= askedAt) return undefined;
  return `${encodeStatus({ ranAt: now, ok: false, lastGoodAt: status?.lastGoodAt ?? null, error })}\n`;
};

const BACKUP_ENDED_UNRECORDED = "The backup stopped before it could record a result.";
const BACKUP_NOT_STARTED = "Avalon Flow couldn't start the backup service.";

/**
 * After the owner's "Back up now" wait ends: a run that truly ended without `backup.sh`'s record
 * is recorded as failed. A wait that ran out while the unit still runs records nothing; the
 * script records its own result when it finishes. Never overwrites a record newer than the ask,
 * and writes beside the file then renames, so a reader never sees half a record.
 */
export const settleTappedBackup = Effect.fn("AvalonHostBackup.settleTappedBackup")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly statusFile: string;
    readonly askedAt: number;
    readonly run: Effect.Effect<ProcessRunOutput, ProcessRunError>;
    /** Whether the backup unit is still going; true when that can't be told. */
    readonly stillRunning: Effect.Effect<boolean>;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const outcome = yield* input.run.pipe(
      Effect.map((out) => (out.code === 0 ? ("done" as const) : ("ended" as const))),
      Effect.catch((error) =>
        Effect.logWarning("Avalon backup wait ended without a result", {
          orgId: input.orgId,
          error: error._tag,
        }).pipe(
          Effect.as(
            error._tag === "ProcessSpawnError" ? ("not_started" as const) : ("waited" as const),
          ),
        ),
      ),
    );
    if (outcome === "done") return "done" as const;
    if (outcome === "waited" && (yield* input.stillRunning)) {
      yield* Effect.logInfo("Avalon backup still running after Back up now stopped waiting", {
        orgId: input.orgId,
      });
      return "running" as const;
    }
    yield* Effect.logWarning("Avalon backup run failed", { orgId: input.orgId, outcome });
    const error = outcome === "not_started" ? BACKUP_NOT_STARTED : BACKUP_ENDED_UNRECORDED;
    const read = fs
      .readFileString(input.statusFile)
      .pipe(Effect.option, Effect.map(Option.getOrUndefined));
    const record = unrecordedRun(yield* read, input.askedAt, yield* Clock.currentTimeMillis, error);
    if (record === undefined) return "recorded" as const;
    const temporary = `${input.statusFile}.${input.askedAt}.tmp`;
    return yield* Effect.gen(function* () {
      yield* fs.writeFileString(temporary, record);
      // backup.sh may have finished in between: its record stands.
      if (unrecordedRun(yield* read, input.askedAt, 0, error) === undefined) {
        yield* fs.remove(temporary);
        return "recorded" as const;
      }
      // A record backup.sh writes between that read and this rename is still lost; only a run
      // that already ended gets here, so that is another run (the nightly timer) finishing.
      yield* fs.rename(temporary, input.statusFile);
      return "failed" as const;
    }).pipe(
      Effect.onError(() =>
        fs.remove(temporary, { force: true }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't remove a backup status draft", {
              orgId: input.orgId,
              cause,
            }),
          ),
        ),
      ),
    );
  },
);

/**
 * Whether the owner should hear about this server's backups: none ever good, or the last good one
 * over 36 hours old. Undefined while the last good one is recent.
 */
export const backupProblem = (statusFile: string | undefined, now: number) => {
  const status = statusOf(statusFile);
  const lastGoodAt = Option.isSome(status) ? status.value.lastGoodAt : null;
  if (lastGoodAt !== null && now - lastGoodAt <= STALE_AFTER) return undefined;
  return { lastGoodAt };
};

/** Posts `body` to the owner level of a company's lead chat; a `messageId` already posted is a no-op. */
const tellOwners = Effect.fn("AvalonHostBackup.tellOwners")(function* (
  org: AvalonOrgId,
  messageId: string,
  body: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* Chat.AvalonChatService;
  const lead = yield* liveLead(sql, org, { prefer: CHIEF_OF_STAFF_DOMAIN }).pipe(
    NodeSqliteClient.readOnly,
  );
  if (lead === undefined) return false;
  yield* chat.notice({
    orgId: org,
    chatId: lead.ownerChatId,
    messageId: AvalonMessageId.make(messageId),
    audience: "owner",
    body,
  });
  return true;
});

const NO_LEAD_NOTICE =
  "No agent is running\n\nNobody is watching for you right now: Avalon Flow is stopped or every agent is paused or retired. Resume one, or add one, in Settings, Agents.";

const epochOf = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

/**
 * Whether a lead (as `liveLead` counts them) is awake: not retired, not paused, and the company's
 * stop switch off. Asleep, `since` is when the last of them went down, which names the episode.
 */
const leadsAwake = Effect.fn("AvalonHostBackup.leadsAwake")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
) {
  const leads = yield* sql<{
    pausedAt: string | null;
    retiredAt: string | null;
    listed: number;
  }>`SELECT a.paused_at AS "pausedAt", a.retired_at AS "retiredAt",
      CASE WHEN l.agent_id IS NULL THEN 0 ELSE 1 END AS listed
    FROM avalon_agents a
    LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.role = 'lead'
    ORDER BY a.created_at, a.agent_id`;
  const [stop] = yield* sql<{ pausedAt: number }>`SELECT paused_at AS "pausedAt"
    FROM avalon_org_state WHERE org_id = ${orgId} AND paused = 1 ORDER BY org_id`;
  const leadAwake = leads.some(
    (lead) => lead.listed === 1 && lead.pausedAt === null && lead.retiredAt === null,
  );
  if (leadAwake && stop === undefined) return { awake: true as const };
  const downs = leads.flatMap((lead) => {
    const at = [lead.pausedAt, lead.retiredAt].flatMap((iso) =>
      iso === null ? [] : [epochOf(iso)],
    );
    return at.length === 0 ? [] : [Math.min(...at)];
  });
  const starts = [
    ...(stop === undefined ? [] : [stop.pausedAt]),
    ...(leadAwake || downs.length === 0 ? [] : [Math.max(...downs)]),
  ];
  return { awake: false as const, since: starts.length === 0 ? 0 : Math.min(...starts) };
});

/**
 * Memory notices are recorded in the told ledger until recovery, even when the owner answers.
 */
export const episodeNotice = Effect.fn("AvalonHostBackup.episodeNotice")(function* (
  orgId: AvalonOrgId,
  prefix: string,
  episode:
    | {
        readonly id: string;
        readonly body: string;
        readonly outsideQuietHours?: true;
        readonly scope?: "cause" | "nightly-streak";
        readonly silentDuringQuietHours?: true;
      }
    | undefined,
  options?: { readonly rememberUntilRecovery?: true; readonly informational?: true },
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* Chat.AvalonChatService;
  const repo = yield* Repository.AvalonChatRepository;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const open = yield* sql<{ waitingId: string; messageId: string; personId: string }>`SELECT
          waiting_id AS "waitingId", message_id AS "messageId", person_id AS "personId"
        FROM avalon_waiting WHERE org_id = ${orgId} AND resolved_at IS NULL
          AND substr(message_id, 1, ${prefix.length}) = ${prefix}
        ORDER BY waiting_id`;
      if (episode === undefined) {
        if (options?.rememberUntilRecovery)
          yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId} AND fact_key = ${prefix}`;
        for (const { waitingId } of open)
          yield* chat.resolveNotice({
            orgId,
            waitingId: AvalonWaitingId.make(waitingId),
            resolution: "closed",
          });
        return;
      }
      const signature = episode.scope === "nightly-streak" ? "nightly-streak" : episode.id;
      const activeId = `${prefix}${episode.id}`;
      const remember = (personId: string, messageId: string) =>
        sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
          VALUES (${orgId}, ${personId}, ${prefix}, ${messageId}, ${signature}, ${now})
          ON CONFLICT DO NOTHING`;
      if (options?.rememberUntilRecovery) {
        const [told] = yield* sql`SELECT 1 FROM avalon_pulse_told
          WHERE org_id = ${orgId} AND fact_key = ${prefix} AND sig = ${signature} LIMIT 1`;
        if (told !== undefined) return;
      }
      const current = open.find(({ messageId }) =>
        episode.scope === "cause"
          ? messageId.startsWith(`${activeId}:`)
          : episode.scope === "nightly-streak"
            ? /^\d{4}-\d{2}-\d{2}$/.test(messageId.slice(prefix.length))
            : true,
      );
      if (current !== undefined) {
        if (options?.rememberUntilRecovery) yield* remember(current.personId, current.messageId);
        return;
      }
      const messageId = AvalonMessageId.make(
        episode.scope === "cause" ? `${activeId}:${SecureRandom.uuidV4Unsafe()}` : activeId,
      );
      if (Option.isSome(yield* repo.getMessage({ orgId, messageId }))) return;
      const [owner] = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
        FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
          AND ${sql.literal(accessSql("p"))} = 'owner'
        ORDER BY p.created_at, p.person_id LIMIT 1`;
      if (owner === undefined) return;
      const quiet =
        (episode.outsideQuietHours === true || episode.silentDuringQuietHours === true) &&
        (yield* personHoldNow(orgId, owner.personId)) !== undefined;
      if (episode.outsideQuietHours === true && quiet) return;
      let chatId = yield* ownerPrivateChat(sql, orgId, owner.personId);
      if (chatId === undefined) {
        // A company that has never added an agent may have no chat for a private notice.
        chatId = AvalonChatId.make(`${STORED_ID.notices}${orgId}:${owner.personId}`);
        const at = DateTime.formatIso(DateTime.makeUnsafe(now));
        yield* repo.createChat({
          orgId,
          chatId,
          kind: "router",
          title: "Avalon Flow notices",
          teamId: null,
          directKey: null,
          lastMessageAt: null,
          createdAt: at,
          archivedAt: null,
        });
        yield* repo.addMember({
          orgId,
          chatId,
          memberId: AvalonMemberId.make(chatId),
          principal: { _tag: "person", personId: owner.personId },
          role: "owner",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* chat.notice({
        orgId,
        chatId,
        messageId,
        body: episode.body,
        ...(episode.silentDuringQuietHours === true && quiet ? { silent: true } : {}),
        audience: "owner",
        ...(options?.informational ? {} : { waitingFor: owner.personId }),
      });
      if (options?.rememberUntilRecovery) yield* remember(owner.personId, messageId);
    }),
  );
});

/** One notice while no lead is awake, closed once one is; a new episode is told again. */
export const checkLeadNotice = Effect.fn("AvalonHostBackup.checkLeadNotice")(function* (
  orgId: AvalonOrgId,
) {
  const leads = yield* leadsAwake(yield* SqlClient.SqlClient, orgId);
  yield* Status.record(
    orgId,
    "agents",
    leads.awake
      ? Status.healthyStatus("agents")
      : {
          state: "failing",
          sentence: "No agent is running.",
          action: "Resume an agent or add one in Settings › Agents.",
        },
  );
  yield* episodeNotice(
    orgId,
    `${STORED_ID.noLead}${orgId}:`,
    leads.awake ? undefined : { id: `since:${leads.since}`, body: NO_LEAD_NOTICE },
    { rememberUntilRecovery: true },
  );
});

const DREAM_NIGHTS_NOTICE = 3;
/** The first failing check, in words a person reads: the file it names means nothing to them. */
const dreamReason = (failure: string) =>
  (failure.split("\n")[0] ?? "")
    .replace(/^\S+\.md\b/, "A memory note")
    .replace(/\bdream\.json\b/, "The night's report")
    .trim();

/**
 * A writer refusal is told on the next check outside quiet hours. Other nightly failures are told after three nights.
 */
export const checkDreamNotice = Effect.fn("AvalonHostBackup.checkDreamNotice")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql<{ ownerDate: string; status: string; failure: string | null }>`
    SELECT owner_date AS "ownerDate", status, failure FROM avalon_dream_runs
    WHERE org_id = ${orgId} AND status IN ('failed', 'succeeded')
    ORDER BY owner_date DESC LIMIT ${DREAM_NIGHTS_NOTICE}`;
  const latest = runs[0];
  if (
    latest !== undefined &&
    (yield* dreamRetryPending(orgId, latest, yield* Clock.currentTimeMillis))
  )
    return;
  const writeFailure =
    latest?.status === "failed" ? savedMemoryWriteFailure(latest.failure ?? "") : undefined;
  const failing =
    runs.length === DREAM_NIGHTS_NOTICE &&
    runs.every(
      (run) =>
        run.status === "failed" &&
        savedMemoryWriteFailure(run.failure ?? "") === undefined &&
        !savedSilentMemoryWriteFailure(run.failure ?? ""),
    );
  const prefix = `${STORED_ID.dreamFailed}${orgId}:`;
  if (writeFailure !== undefined) {
    yield* recordNightlyMemory(orgId, writeFailure);
    if (memoryAction(writeFailure) === null) return;
    yield* episodeNotice(
      orgId,
      prefix,
      {
        id: writeFailure,
        body: MEMORY_WRITE_FAILURE_WORDS[writeFailure],
        outsideQuietHours: true,
        scope: "cause",
      },
      { rememberUntilRecovery: true },
    );
    return;
  }
  if (!failing && latest?.status !== "succeeded") return;
  yield* recordNightlyMemory(orgId, failing ? "nightly-streak" : undefined);
  const first = runs.at(-1);
  const reason = dreamReason(latest?.failure ?? "");
  yield* episodeNotice(
    orgId,
    prefix,
    failing && first !== undefined
      ? {
          id: first.ownerDate,
          outsideQuietHours: true,
          scope: "nightly-streak",
          body: `Avalon Flow's nightly memory update has failed three nights in a row\n\nEach night it reads the day and writes down what is worth remembering. That has not finished for three nights, so nothing new was remembered from them. Nothing it already remembered was lost, and tonight it will read those days again.${reason === "" ? "" : `\n\nFor whoever looks after it, the last night stopped on: ${reason}${/[.!?]$/.test(reason) ? "" : "."}`}`,
        }
      : undefined,
    { rememberUntilRecovery: true },
  );
});

/**
 * `checkLeadNotice` right after a pause, resume, retire or stop, so the notice isn't up to an
 * hour late. Skipped where the chat services aren't provided; the hourly check covers that.
 */
export const checkLeadNoticeNow = Effect.fn("AvalonHostBackup.checkLeadNoticeNow")(function* (
  orgId: AvalonOrgId,
) {
  const chat = yield* Effect.serviceOption(Chat.AvalonChatService);
  const repo = yield* Effect.serviceOption(Repository.AvalonChatRepository);
  if (Option.isNone(chat) || Option.isNone(repo)) return;
  yield* checkLeadNotice(orgId).pipe(
    Effect.provideService(Chat.AvalonChatService, chat.value),
    Effect.provideService(Repository.AvalonChatRepository, repo.value),
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon no-agent notice failed", { orgId, cause }),
    ),
  );
});

export const LOW_ON_SPACE =
  "Avalon Flow's computer is running low on space, and agents will stop working if it runs out. Avalon Flow cleared out old temporary files, but it's still low. Settings › Avalon Flow's computer shows what's using the space, and Free up space now clears again.";

const LOW_SPACE_PERCENT = 20;

export interface SpaceReading {
  readonly folder: string;
  readonly freeBytes: number;
  readonly totalBytes: number;
}

class SpaceReadError extends Schema.TaggedError<SpaceReadError>()("AvalonHostSpaceReadError", {
  folder: Schema.String,
  cause: Schema.Defect(),
}) {}

/** One statfs; none when the folder can't be read. */
export const readSpace = (folder: string) =>
  Effect.tryPromise({
    try: () => NodeFSP.statfs(folder),
    catch: (cause) => new SpaceReadError({ folder, cause }),
  }).pipe(
    Effect.map((stats): SpaceReading => ({
      folder,
      freeBytes: stats.bavail * stats.bsize,
      totalBytes: stats.blocks * stats.bsize,
    })),
    Effect.option,
  );

/** Avalon's temp folder, the system one agents also write to (skipped where it doesn't exist), and the T3 home. */
export const spaceFolders = (baseDir: string) => [...new Set([NodeOS.tmpdir(), "/tmp", baseDir])];

const lowOf = (readings: ReadonlyArray<Option.Option<SpaceReading>>) =>
  readings
    .flatMap((reading) => Option.toArray(reading))
    .filter(
      (reading) =>
        reading.totalBytes > 0 && reading.freeBytes * 100 < reading.totalBytes * LOW_SPACE_PERCENT,
    );

/**
 * When a folder's disk has less than 20% left: clears old temporary files at once (`clean`), and
 * if it is still low, warns in the log and tells a company's owners once per episode, at most once
 * per UTC day. A folder it can't read is skipped. The notice is only on an Avalon host.
 */
export const warnIfLowOnSpace = Effect.fn("AvalonHostBackup.warnIfLowOnSpace")(function* (
  org: AvalonOrgId,
  folders: ReadonlyArray<string>,
  read: (folder: string) => Effect.Effect<Option.Option<SpaceReading>> = readSpace,
  clean: Effect.Effect<{ readonly ran: boolean }> = Effect.succeed({ ran: false }),
) {
  const before = yield* Effect.forEach(folders, read);
  const lowBefore = lowOf(before);
  const cleaned = lowBefore.length > 0 ? yield* clean : { ran: false };
  const after = lowBefore.length > 0 ? yield* Effect.forEach(folders, read) : before;
  const low = lowOf(after);
  if (low.length === 0) {
    if (after.every(Option.isSome))
      yield* Status.record(org, "disk_space", Status.healthyStatus("disk_space"));
    return;
  }
  yield* Effect.logWarning("Avalon host is low on space", {
    orgId: org,
    cleaned: cleaned.ran,
    low: low.map((reading) => ({
      ...reading,
      percentLeft: Math.floor((reading.freeBytes * 100) / reading.totalBytes),
    })),
  });
  const day = Math.floor((yield* Clock.currentTimeMillis) / DAY_MS);
  const managed = Option.isSome(yield* Config.option(Config.String("AVALON_CHECKOUT")));
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const observed = yield* Status.record(org, "disk_space", {
        state: "needs_attention",
        sentence: "Avalon Flow's computer is running low on space.",
        action: managed
          ? "Open Settings › Avalon Flow's computer to free up space."
          : "Ask whoever looks after the computer to free up space.",
      });
      if (
        managed &&
        observed?.toldAt === null &&
        (yield* tellOwners(org, `${STORED_ID.host}low-space:${org}:${day}`, LOW_ON_SPACE).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Avalon low-space notice could not be posted", {
              orgId: org,
              cause,
            }).pipe(Effect.as(false)),
          ),
        ))
      )
        yield* Status.markTold(org, "disk_space");
    }),
  );
});
