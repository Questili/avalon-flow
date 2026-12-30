import { agentWorkLimits } from "../agentWorkLimits.ts";
import { nativeLane } from "./personal.ts";
import { ownClockOf, readNativeTask, readSchedule } from "../triggers/avalonSchedules.ts";
import { hasOccurrence } from "../triggers/ownClock.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonPersonId,
  avalonOwnerLevel,
  type AvalonPersonAccess,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonTriggerFired } from "@t3tools/contracts/avalonTriggers";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { personCanReadChat } from "../chat/memberAccess.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { iso } from "../dayText.ts";
import * as Reach from "../lead/Reach.ts";
import { validZone } from "../triggers/quietHold.ts";
import { directChatWith } from "../triggers/deferralOrigin.ts";
import { readOwnerZone } from "../work/recordRows.ts";
import { pausedCard, updateScheduleCard } from "./cardState.ts";
import { heldAfterOutside } from "./controls.ts";
import { notice } from "./notice.ts";
import { clearWait, scheduledMoved, targetOf } from "./wait.ts";
import { personAccess, scheduleRows, type SourceRow } from "./rows.ts";
import {
  HANDED_OFF,
  NOTHING_TO_REPORT,
  OVERLAPPING_RUN,
  type ScheduledRunMark,
} from "./runMark.ts";

export { NOTHING_TO_REPORT, OVERLAPPING_RUN };

export const ALLOWANCE_WAIT =
  "Today's scheduled-run allowance is used up. This run will wait until it resets.";
const nothingToReport = (reason: string | null) =>
  reason === NOTHING_TO_REPORT || reason === "nothing to report.";
export const failurePause = "Paused after 3 failed runs";
export const manualScheduledFire = (fireId: string) =>
  fireId.endsWith(":manual") ||
  fireId.startsWith("scheduled-now:") ||
  /^schedule:.*:now:\d+$/.test(fireId);

// Company settings will supply these defaults here.
const scheduledRunCap = (person: { readonly access: AvalonPersonAccess }) =>
  avalonOwnerLevel(person.access) ? 60 : 20;

export const allowance = Effect.fn("AvalonScheduled.allowance")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: string,
  person: { readonly access: AvalonPersonAccess; readonly zone: string | null },
  now: number,
) {
  const zone =
    validZone(person.zone) ??
    (yield* readOwnerZone(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))).zone;
  const local = DateTime.makeZonedUnsafe(now, { timeZone: zone });
  const day = DateTime.formatIsoDate(local);
  const reset = DateTime.toEpochMillis(DateTime.add(DateTime.startOf(local, "day"), { days: 1 }));
  const [used] = yield* sql<{
    count: number;
  }>`SELECT COUNT(*) AS count FROM avalon_scheduled_admissions
    WHERE org_id = ${orgId} AND person_id = ${personId} AND day = ${day}`;
  return { usedToday: used?.count ?? 0, cap: scheduledRunCap(person), reset, day };
});

export const readRuns = Effect.fn("AvalonScheduled.readRuns")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  id: string,
  limit: 1 | 5,
) {
  const rows = yield* sql<{
    at: number;
    reason: string | null;
  }>`SELECT at, reason FROM avalon_scheduled_results
    WHERE org_id = ${orgId} AND id = ${id} ORDER BY at DESC, fire_id DESC LIMIT ${limit}`;
  return rows.map(({ at, reason }) =>
    reason === null
      ? { at: iso(at), outcome: "posted" as const }
      : nothingToReport(reason)
        ? { at: iso(at), outcome: "nothing_new" as const }
        : reason === HANDED_OFF
          ? { at: iso(at), outcome: "handed_off" as const }
          : { at: iso(at), outcome: "could_not_run" as const, reason },
  );
});

export const heldUntil = Effect.fn("AvalonScheduled.heldUntil")(function* (
  sql: SqlClient.SqlClient,
  fire: AvalonTriggerFired,
) {
  const target = targetOf(fire);
  if (target === undefined) return null;
  const [row] = yield* sql<{
    until: number;
  }>`SELECT waiting_until AS until FROM avalon_scheduled_control WHERE org_id = ${fire.orgId}
    AND id = ${target.id} AND waiting_fire = ${fire.fireId} AND waiting_until IS NOT NULL
    ORDER BY id LIMIT 1`;
  return row?.until ?? null;
});

const destinationAllowed = Effect.fn("AvalonScheduled.destinationAllowed")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  row: SourceRow,
) {
  if (row.chatId === null) return true;
  return yield* personCanReadChat(
    orgId,
    AvalonPersonId.make(row.ownerId),
    AvalonChatId.make(row.chatId),
  ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
});

export const scheduledGate = Effect.fn("AvalonScheduled.gate")(function* (
  sql: SqlClient.SqlClient,
  fire: AvalonTriggerFired,
  now: number,
) {
  const target = targetOf(fire);
  if (target === undefined) return { kind: "run" as const };
  const { orgId, fireId } = fire;
  const [row] = yield* scheduleRows(sql, orgId, { id: target.id });
  const [control] = yield* sql<{
    deleted: number;
    pausedAt: number | null;
    resumedAt: number | null;
    note: string | null;
  }>`SELECT deleted_at IS NOT NULL AS deleted, paused_at AS "pausedAt",
    resumed_at AS "resumedAt", note
    FROM avalon_scheduled_control WHERE org_id = ${orgId} AND id = ${target.id} ORDER BY id`;
  if (control?.deleted === 1) return { kind: "drop" as const };
  const dueAt = Date.parse(fire.dueAt);
  if (
    target.id.startsWith("native:") &&
    !manualScheduledFire(fireId) &&
    dueAt > Date.parse(fire.firedAt)
  ) {
    const source = yield* readSchedule(sql, orgId, target.id.slice("native:".length));
    const task = source === undefined ? undefined : yield* readNativeTask(sql, source.taskId);
    const kept = source === undefined || task === undefined ? undefined : ownClockOf(source, task);
    if (kept === undefined || !hasOccurrence(kept, dueAt)) return { kind: "drop" as const };
  }
  if (row === undefined)
    return control !== undefined && heldAfterOutside(control)
      ? { kind: "drop" as const }
      : { kind: "run" as const };
  if (row.completed || row.setupMissing === 1) return { kind: "drop" as const };
  const manual = manualScheduledFire(fireId);
  if (row.pausedAt !== null && (!manual || row.pausedByOwner === 1 || heldAfterOutside(row))) {
    if (row.repeats || target.headsUp || manual) return { kind: "drop" as const };
    // Resume releases a due one-off, rather than running it while paused or losing it forever.
    yield* sql`UPDATE avalon_trigger_inbox SET retry_at = 9007199254740991
      WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
    return { kind: "wait" as const, row, until: null };
  }
  if (
    !manual &&
    row.repeats &&
    control?.resumedAt !== null &&
    control?.resumedAt !== undefined &&
    dueAt <= control.resumedAt
  )
    return { kind: "drop" as const };
  const limited = yield* agentWorkLimits;
  if (limited && row.waitingFire !== null && row.waitingFire !== fireId && row.repeats)
    return { kind: "drop" as const };
  const person = yield* personAccess(sql, orgId, row.ownerId);
  if (person === undefined)
    return { kind: "failed" as const, row, reason: "The person who set it has left." };
  if (row.kind === "memory" && !(yield* destinationAllowed(sql, orgId, row)))
    return {
      kind: "failed" as const,
      row,
      reason: "The person who set it can no longer use its chat.",
    };
  if (row.kind !== "once" && row.agentRuns === 1 && row.agentId !== null) {
    const allowed = yield* Reach.reaches(
      orgId,
      Reach.person(AvalonPersonId.make(row.ownerId)),
      Reach.agent(AvalonAgentId.make(row.agentId)),
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    if (!allowed)
      return {
        kind: "failed" as const,
        row,
        reason: "The person who set it can no longer use its agent.",
      };
  }
  if (target.headsUp || !row.agentRuns) return { kind: "run" as const, row };
  const period = yield* allowance(sql, orgId, row.ownerId, person, now);
  if (limited && period.usedToday >= period.cap) {
    yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, waiting_fire, waiting_until)
      VALUES (${orgId}, ${row.id}, ${fireId}, ${period.reset})
      ON CONFLICT (org_id, id) DO UPDATE SET waiting_fire = excluded.waiting_fire,
        waiting_until = excluded.waiting_until`;
    yield* sql`UPDATE avalon_trigger_inbox SET retry_at = ${period.reset}
      WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
    yield* scheduledMoved(orgId);
    if (row.kind === "native" && row.waitingFire !== fireId) {
      const source = yield* readSchedule(sql, orgId, row.itemId);
      if (source !== undefined && (yield* nativeLane(sql, source)) === "personal")
        return {
          kind: "wait" as const,
          row,
          until: period.reset,
          notice: { row, chatId: source.chatId },
        };
    }
    return { kind: "wait" as const, row, until: period.reset };
  }
  return { kind: "run" as const, row, day: period.day };
});

export const markAdmission = Effect.fn("AvalonScheduled.markAdmission")(function* (
  sql: SqlClient.SqlClient,
  fire: AvalonTriggerFired,
  owner: string,
  day: string,
) {
  yield* sql`DELETE FROM avalon_scheduled_admissions WHERE org_id = ${fire.orgId}
    AND person_id = ${owner} AND day < date(${day}, '-2 day')`;
  yield* sql`INSERT INTO avalon_scheduled_admissions (org_id, fire_id, person_id, day)
    VALUES (${fire.orgId}, ${fire.fireId}, ${owner}, ${day})
    ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id`;
});

export const recordRun = Effect.fn("AvalonScheduled.recordRun")(function* (
  deps: {
    readonly sql: SqlClient.SqlClient;
    readonly repo: Repository.AvalonChatRepository["Service"];
    readonly hub: Option.Option<AvalonChatHub["Service"]>;
  },
  orgId: AvalonOrgId,
  id: string,
  fireId: string,
  at: number,
  mark: ScheduledRunMark,
) {
  if (mark.kind === "overlap" || mark.kind === "omit") return;
  const reason =
    mark.kind === "posted"
      ? null
      : mark.kind === "nothing_new"
        ? NOTHING_TO_REPORT
        : mark.kind === "handed_off"
          ? HANDED_OFF
          : mark.reason;
  const countsAsFailure = mark.kind === "failed";
  const { sql } = deps;
  const [row] = yield* scheduleRows(sql, orgId, { id });
  if (row === undefined) return;
  const inserted = yield* sql`INSERT INTO avalon_scheduled_results
    (org_id, id, fire_id, at, reason, counts_as_failure)
    VALUES (${orgId}, ${id}, ${fireId}, ${at}, ${reason?.slice(0, 180) ?? null}, ${countsAsFailure ? 1 : 0})
    ON CONFLICT (org_id, id, fire_id) DO NOTHING RETURNING fire_id`;
  if (inserted.length === 0) return;
  yield* scheduledMoved(orgId);
  yield* sql`DELETE FROM avalon_scheduled_results WHERE org_id = ${orgId} AND id = ${id}
    AND fire_id IN (SELECT fire_id FROM avalon_scheduled_results WHERE org_id = ${orgId} AND id = ${id}
      ORDER BY at DESC, fire_id DESC LIMIT -1 OFFSET 5)`;
  if (!row.repeats || !countsAsFailure || row.pausedAt !== null || !row.on) return;
  const last = yield* sql<{ failure: number }>`SELECT counts_as_failure AS failure
    FROM avalon_scheduled_results WHERE org_id = ${orgId} AND id = ${id}
    AND reason IS NOT ${OVERLAPPING_RUN}
    ORDER BY at DESC, fire_id DESC LIMIT 3`;
  if (last.length !== 3 || last.some((run) => !run.failure)) return;
  yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, paused_at, note)
    VALUES (${orgId}, ${id}, ${at}, ${failurePause})
    ON CONFLICT (org_id, id) DO UPDATE SET paused_at = excluded.paused_at,
      note = excluded.note, paused_by = NULL, paused_by_owner = 0`;
  yield* updateScheduleCard(deps, orgId, row.itemId, at, (card) => pausedCard(card, failurePause));
  if (row.ownerLeft || row.agentId === null) return;
  const chatId = yield* directChatWith(sql, orgId, row.ownerId, row.agentId);
  if (chatId === undefined) return;
  const message = yield* notice(
    orgId,
    chatId,
    `scheduled-pause:${id}:${fireId}`,
    `"${row.title}": ${failurePause}.`,
    at,
    "chat",
  ).pipe(Effect.provideService(Repository.AvalonChatRepository, deps.repo));
  if (Option.isSome(deps.hub))
    yield* sql.afterCommit(deps.hub.value.publish({ type: "message.posted", orgId, message }));
});

export { clearWait, targetOf };
