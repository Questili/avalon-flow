import {
  formatKinWhen,
  KIN_TEXT_LOCALE,
  KinAgentId,
  KinOrgId,
  KinPersonId,
  type KinMessageId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { noticeHolder } from "../../pulse/holderNotice.ts";
import { KinPushSender } from "../../push/KinPushSenderService.ts";
import { noteAbout } from "../../push/pushAbout.ts";
import { shortHash } from "../../shortHash.ts";
import { validZone } from "../../triggers/quietHold.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { addDate } from "../reader.ts";
import type { Who } from "../types.ts";
import {
  loadLiveSpaces,
  readRecordDoneState,
  readVisibleRecordTitle,
  readVisibleWaits,
  viewerWho,
  type LiveSpaces,
} from "./query.ts";

export type WaitReminderPhase = "before" | "on" | "late";

const PHASE_RANK: Readonly<Record<WaitReminderPhase, number>> = {
  before: 1,
  on: 2,
  late: 3,
};

const ensuredDbs = new WeakSet<SqlClient.SqlClient>();

/** Ensures the durable tables for Space wait reminders and done notices exist. */
export const ensureWaitTables = Effect.fn("SpaceWaits.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  if (ensuredDbs.has(sql)) return;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_wait_reminders (
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    wait_name TEXT NOT NULL,
    person_id TEXT NOT NULL,
    due_key TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('before', 'on', 'late')),
    phase_rank INTEGER NOT NULL CHECK (phase_rank IN (1, 2, 3)),
    sent_at INTEGER NOT NULL,
    message_id TEXT,
    PRIMARY KEY (org_id, record_id, wait_name, person_id, due_key, phase)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_wait_state (
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    space TEXT NOT NULL,
    kind TEXT NOT NULL,
    added_by TEXT NOT NULL,
    done_notified_at INTEGER,
    done_message_id TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, record_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_wait_cursor (
    org_id TEXT NOT NULL PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`;
  ensuredDbs.add(sql);
});

/** Which reminder phase applies now on the recipient's clock: before the day, on it, or late. */
export function waitPhase(by: string, nowMs: number, zone: string): WaitReminderPhase | undefined {
  const localNow = timeIn(nowMs, zone).slice(0, 16);
  const today = localNow.slice(0, 10);
  const dueDay = by.slice(0, 10);
  if (by < localNow.slice(0, by.length)) return "late";
  if (dueDay === today) return "on";
  const tomorrow = addDate(today, 1, "days");
  if (tomorrow !== null && dueDay === tomorrow) return "before";
  return undefined;
}

const ended = (text: string) => (/[.!?…]["”’)]?$/.test(text) ? text : `${text}.`);

const formatDueDay = (by: string, today: string, locale: string) => {
  const day = by.slice(0, 10);
  const parsed = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed)) return by;
  const style = day.slice(0, 4) === today.slice(0, 4) ? "date" : "dateYear";
  const formatted = formatKinWhen(parsed, style, { zone: "UTC", locale }).replace(/,/g, "");
  return by.length > 10 ? `${formatted} at ${by.slice(11, 16)}` : formatted;
};

export function reminderBody(input: {
  readonly title: string;
  readonly spaceName: string;
  readonly by: string;
  readonly phase: WaitReminderPhase;
  readonly today: string;
  readonly locale?: string | undefined;
  readonly say?: string | undefined;
}): string {
  const atTime = input.by.length > 10 ? ` at ${input.by.slice(11, 16)}` : "";
  const extra = input.say ? ` ${ended(input.say)}` : "";
  if (input.phase === "before")
    return `${input.title} (${input.spaceName}) is due tomorrow${atTime}.${extra}`;
  if (input.phase === "on")
    return `${input.title} (${input.spaceName}) is due today${atTime}.${extra}`;
  return `${input.title} (${input.spaceName}) is past due (was due ${formatDueDay(input.by, input.today, input.locale ?? KIN_TEXT_LOCALE)}).${extra}`;
}

export function doneBody(input: {
  readonly title: string;
  readonly spaceName: string;
  readonly completerName?: string | undefined;
}): string {
  return input.completerName
    ? `${input.completerName} finished ${input.title} (${input.spaceName}).`
    : `${input.title} (${input.spaceName}) is done.`;
}

const waitAboutKey = (recordId: string, waitName: string) => `engine-wait:${recordId}:${waitName}`;

const carrierAgent = Effect.fn("SpaceWaits.carrier")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const chief = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (chief !== undefined) return chief.agentId;
  const [anyAgent] = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM kin_agents
    WHERE org_id = ${orgId} AND retired_at IS NULL ORDER BY created_at, agent_id LIMIT 1`;
  return anyAgent === undefined ? undefined : KinAgentId.make(anyAgent.agentId);
});

const personProfile = Effect.fn("SpaceWaits.personProfile")(function* (
  orgId: KinOrgId,
  personId: string,
  companyZone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    personId: string;
    name: string;
    zone: string | null;
    removed: number;
  }>`SELECT person_id AS "personId", display_name AS name, time_zone AS zone,
      removed_at IS NOT NULL AS removed
    FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId} LIMIT 1`;
  if (row === undefined || row.removed === 1) return undefined;
  const owner = yield* ownerLevel(orgId, KinPersonId.make(row.personId));
  return {
    personId: KinPersonId.make(row.personId),
    name: row.name,
    zone: validZone(row.zone) ?? companyZone,
    owner,
  };
});

const actorName = Effect.fn("SpaceWaits.actorName")(function* (orgId: KinOrgId, id: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
      WHERE org_id = ${orgId} AND person_id = ${id}
    UNION ALL
    SELECT display_name AS name FROM kin_agents
      WHERE org_id = ${orgId} AND agent_id = ${id}
    LIMIT 1`;
  return row?.name;
});

const settleRecordPushes = Effect.fn("SpaceWaits.settlePushes")(function* (
  orgId: KinOrgId,
  recordId: string,
) {
  const push = yield* Effect.serviceOption(KinPushSender);
  if (Option.isNone(push)) return;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ waitName: string }>`SELECT DISTINCT wait_name AS "waitName"
    FROM kin_engine_wait_reminders WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  if (rows.length === 0) return;
  yield* push.value.settle(orgId, {
    keys: rows.map((row) => waitAboutKey(recordId, row.waitName)),
  });
});

export type SweepSummary = {
  readonly reminded: number;
  readonly doneNotified: number;
};

/**
 * Sweeps one organization's live Spaces:
 * 1. Sends each waiting person a before-the-day, on-the-day, and late reminder once each (surviving
 *    restarts and clock changes, respecting visibility and quiet hours).
 * 2. Tells whoever asked (`added_by`) when a waiting record becomes done, once, if they still see it.
 */
export const sweepOrg = Effect.fn("SpaceWaits.sweepOrg")(function* (
  orgId: KinOrgId,
  nowOverride?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureWaitTables();
  const live: LiveSpaces | undefined = yield* loadLiveSpaces(orgId);
  if (live === undefined) return { reminded: 0, doneNotified: 0 } satisfies SweepSummary;

  const nowMs = nowOverride ?? (yield* Clock.currentTimeMillis);
  const companyZone = yield* ownerZone(orgId);
  const locale = yield* textLocale(orgId);
  const companyMoment = timeIn(nowMs, companyZone).slice(0, 16);
  const agentId = yield* carrierAgent(orgId);

  const ownerSight: Who = { id: "", owner: true, roles: [] };
  const activeWaits = yield* readVisibleWaits({
    orgId,
    who: ownerSight,
    moment: companyMoment,
    live,
  });

  type PersonProfile = Effect.Success<ReturnType<typeof personProfile>>;
  const activeRecordIds = new Set<string>();
  const profiles = new Map<string, PersonProfile>();
  const loadProfile = Effect.fnUntraced(function* (personId: string) {
    if (profiles.has(personId)) return profiles.get(personId);
    const loaded = yield* personProfile(orgId, personId, companyZone);
    profiles.set(personId, loaded);
    return loaded;
  });

  let reminded = 0;

  for (const wait of activeWaits) {
    activeRecordIds.add(wait.recordId);
    // Track every currently-waiting record so completion notices survive restarts.
    yield* sql`INSERT INTO kin_engine_wait_state
        (org_id, record_id, space, kind, added_by, updated_at)
      VALUES (${orgId}, ${wait.recordId}, ${wait.space}, ${wait.kind}, ${wait.addedBy}, ${nowMs})
      ON CONFLICT (org_id, record_id) DO UPDATE SET
        space = excluded.space,
        kind = excluded.kind,
        updated_at = excluded.updated_at`;

    if (wait.who === null || wait.by === undefined || agentId === undefined) continue;
    const recipient = yield* loadProfile(wait.who);
    if (recipient === undefined) continue;
    const phase = waitPhase(wait.by, nowMs, recipient.zone);
    if (phase === undefined) continue;
    const rank = PHASE_RANK[phase];

    // Monotonic per (record, wait, person, due_key): clock going back never resends an earlier phase.
    const [prior] = yield* sql<{ maxRank: number | null }>`SELECT MAX(phase_rank) AS "maxRank"
      FROM kin_engine_wait_reminders
      WHERE org_id = ${orgId} AND record_id = ${wait.recordId} AND wait_name = ${wait.wait}
        AND person_id = ${recipient.personId} AND due_key = ${wait.by}`;
    if ((prior?.maxRank ?? 0) >= rank) continue;

    // Verify viewer sight before reminding so hidden records or hidden due dates never leak.
    const viewer = yield* viewerWho(orgId, { id: recipient.personId, owner: recipient.owner });
    const recipientMoment = timeIn(nowMs, recipient.zone).slice(0, 16);
    const visible = yield* readVisibleWaits({
      orgId,
      who: viewer,
      moment: recipientMoment,
      onlyWho: recipient.personId,
      recordId: wait.recordId,
      live,
    });
    const shown = visible.find((one) => one.wait === wait.wait);
    if (shown === undefined || shown.by === undefined) continue;

    const body = reminderBody({
      title: shown.title || shown.kindLabel,
      spaceName: shown.spaceName,
      by: shown.by,
      phase,
      today: recipientMoment.slice(0, 10),
      locale,
      say: shown.say,
    });
    const key = shortHash(
      `engine-wait\0${orgId}\0${wait.recordId}\0${wait.wait}\0${recipient.personId}\0${wait.by}\0${phase}`,
      32,
    );
    const noticeId: KinMessageId | undefined = yield* noticeHolder({
      orgId,
      personId: recipient.personId,
      agentId,
      body,
      key,
    });
    if (noticeId === undefined) continue;
    yield* noteAbout(orgId, noticeId, [waitAboutKey(wait.recordId, wait.wait)]);
    yield* sql`INSERT INTO kin_engine_wait_reminders
        (org_id, record_id, wait_name, person_id, due_key, phase, phase_rank, sent_at, message_id)
      VALUES (${orgId}, ${wait.recordId}, ${wait.wait}, ${recipient.personId}, ${wait.by},
        ${phase}, ${rank}, ${nowMs}, ${noticeId})
      ON CONFLICT DO NOTHING`;
    reminded += 1;
  }

  // Check records that stopped waiting, plus any edit/move since our last cursor (catches add->done between sweeps).
  const [cursor] = yield* sql<{ lastSeq: number }>`SELECT last_seq AS "lastSeq"
    FROM kin_engine_wait_cursor WHERE org_id = ${orgId}`;
  const lastSeq = cursor?.lastSeq ?? 0;
  const recentChanges = yield* sql<{
    seq: number;
    recordId: string;
    kindName: string;
    op: string;
  }>`SELECT c.seq, i.id AS "recordId", k.name AS "kindName", c.op
    FROM kin_engine_changes c
    JOIN kin_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
    JOIN kin_engine_kinds k ON k.kind = c.kind
    WHERE c.org_id = ${orgId} AND c.seq > ${lastSeq} AND c.rid IS NOT NULL
    ORDER BY c.seq ASC`;
  const [maxRow] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM kin_engine_changes WHERE org_id = ${orgId}`;
  const newestSeq = Math.max(lastSeq, maxRow?.seq ?? 0);

  const trackedOpen = yield* sql<{ recordId: string; kind: string }>`SELECT record_id AS "recordId",
      kind
    FROM kin_engine_wait_state
    WHERE org_id = ${orgId} AND done_notified_at IS NULL`;

  const candidates = new Map<string, string>();
  for (const row of trackedOpen)
    if (!activeRecordIds.has(row.recordId)) candidates.set(row.recordId, row.kind);
  for (const change of recentChanges) {
    if (change.op !== "edit" && change.op !== "move") continue;
    const kind = live.c.kinds[change.kindName];
    if (kind === undefined || kind.waits.length === 0 || kind.done === undefined) continue;
    if (live.paused.has(kind.space)) continue;
    if (!activeRecordIds.has(change.recordId)) candidates.set(change.recordId, change.kindName);
  }

  let doneNotified = 0;

  for (const [recordId, kindName] of candidates) {
    const [existing] = yield* sql<{ doneAt: number | null }>`SELECT done_notified_at AS "doneAt"
      FROM kin_engine_wait_state WHERE org_id = ${orgId} AND record_id = ${recordId}`;
    if (existing?.doneAt != null) continue;

    const state = yield* readRecordDoneState({
      orgId,
      live,
      kindName,
      recordId,
      moment: companyMoment,
    });
    if (state === undefined) {
      yield* settleRecordPushes(orgId, recordId);
      yield* sql`DELETE FROM kin_engine_wait_state
        WHERE org_id = ${orgId} AND record_id = ${recordId} AND done_notified_at IS NULL`;
      continue;
    }
    if (!state.done) continue;

    yield* settleRecordPushes(orgId, recordId);

    const [directCompleter] = yield* sql<{ byId: string }>`SELECT by_id AS "byId"
      FROM kin_engine_changes
      WHERE org_id = ${orgId} AND rid = ${state.rid} AND seq > ${lastSeq} AND op IN ('edit', 'move')
      ORDER BY seq DESC LIMIT 1`;
    const [linkedCompleter] =
      directCompleter !== undefined
        ? [directCompleter]
        : yield* sql<{ byId: string }>`SELECT by_id AS "byId"
            FROM kin_engine_changes
            WHERE org_id = ${orgId} AND seq > ${lastSeq} AND rid IS NOT NULL
            ORDER BY seq DESC LIMIT 1`;
    const completedBy = linkedCompleter?.byId;
    const asker = yield* loadProfile(state.addedBy);

    const markSettled = (messageId: string | null) =>
      sql`INSERT INTO kin_engine_wait_state
          (org_id, record_id, space, kind, added_by, done_notified_at, done_message_id, updated_at)
        VALUES (${orgId}, ${recordId}, ${state.space}, ${state.kind}, ${state.addedBy},
          ${nowMs}, ${messageId}, ${nowMs})
        ON CONFLICT (org_id, record_id) DO UPDATE SET
          done_notified_at = COALESCE(kin_engine_wait_state.done_notified_at, excluded.done_notified_at),
          done_message_id = COALESCE(kin_engine_wait_state.done_message_id, excluded.done_message_id),
          updated_at = excluded.updated_at`;

    // Don't tell someone they finished their own record, or tell a removed person / agent.
    if (asker === undefined || completedBy === asker.personId) {
      yield* markSettled(null);
      continue;
    }

    // Viewer sight check: if the asker can no longer open this record, never reveal it finished.
    const askerWho = yield* viewerWho(orgId, { id: asker.personId, owner: asker.owner });
    const visibleTitle = yield* readVisibleRecordTitle({
      live,
      who: askerWho,
      kindName: state.kind,
      recordId,
      moment: timeIn(nowMs, asker.zone).slice(0, 16),
    });
    if (visibleTitle === undefined) {
      yield* markSettled(null);
      continue;
    }

    if (agentId === undefined) continue;
    const completerName =
      completedBy === undefined ? undefined : yield* actorName(orgId, completedBy);
    const body = doneBody({
      title: visibleTitle,
      spaceName: state.spaceName,
      completerName,
    });
    const key = shortHash(`engine-done\0${orgId}\0${recordId}\0${asker.personId}`, 32);
    const noticeId = yield* noticeHolder({
      orgId,
      personId: asker.personId,
      agentId,
      body,
      key,
    });
    if (noticeId === undefined) continue;
    yield* markSettled(noticeId);
    doneNotified += 1;
  }

  yield* sql`INSERT INTO kin_engine_wait_cursor (org_id, last_seq)
    VALUES (${orgId}, ${newestSeq})
    ON CONFLICT (org_id) DO UPDATE SET last_seq = MAX(kin_engine_wait_cursor.last_seq, excluded.last_seq)`;

  return { reminded, doneNotified };
});
