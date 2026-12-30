import { canResume, heldAfterOutside, paused, resumeSchedule } from "../scheduled/controls.ts";
import { checkInSource, ownerRoutineSetter, personalSetter } from "../scheduled/personal.ts";
import {
  personAccess,
  PRIVATE_SCHEDULE_TITLE,
  scheduleRows,
  scheduledId,
} from "../scheduled/rows.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import type {
  AvalonBriefSaveInput,
  AvalonCheckInActInput,
  AvalonCheckInSaveInput,
} from "@t3tools/contracts/avalonPulse";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { holds } from "../people/handoverRows.ts";
import { ownsAgent } from "../people/AvalonAccess.ts";
import { validZone } from "../runtime/NotificationPolicy.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { nativeTapPending } from "../triggers/nativeTap.ts";
import { workingDays } from "../work/companyProfile.ts";
import { ownerOnly, viewerOf } from "../work/ownerWork.ts";
import { ownerZone } from "../work/recordRows.ts";
import { coveredToday } from "./checkIn.ts";
import { BRIEF_SLUGS, inOwnerTime, onHostClock } from "./checkInSeeds.ts";
import { decodeStoredMorning, morningJson, morningOf, pageReaders } from "./personMorning.ts";

/**
 * Check-ins as Settings shows them, in the owner's time. Run now, off, on and remove are taps
 * the schedules' next pass applies; a new time or a new check-in saves the task now.
 */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const unread = <A, R>(
  self: Effect.Effect<A, AvalonChatError | SqlError.SqlError | Schema.SchemaError, R>,
) =>
  Effect.mapError(self, (error) =>
    error._tag === "AvalonChatError"
      ? error
      : new AvalonChatError({ reason: "unavailable", message: "Check-ins are unavailable." }),
  );

const leadsOf = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql<{ agentId: string; name: string; chatId: string }>`SELECT l.agent_id AS "agentId",
      l.name, l.owner_chat_id AS "chatId"
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL
    WHERE l.org_id = ${orgId} ORDER BY a.created_at, l.agent_id`;

const keptTime = Effect.fn("AvalonCheckIns.keptTime")(function* (
  orgId: AvalonOrgId,
  row: { readonly agentId: string; readonly scheduleId?: string | undefined },
  said: { readonly at: string; readonly days: ReadonlyArray<number>; readonly zone: string },
  now: number,
  around: boolean,
) {
  const person = yield* AvalonSchedules.anchorZone(orgId, row);
  return {
    every: onHostClock(said.at, said.days, said.zone, AvalonSchedules.hostTimeZone(), now, around),
    ownerTime: { ...said, ...(said.zone === person ? {} : { named: true }) },
  };
});

const read = Effect.fn("AvalonCheckIns.read")(function* (orgId: AvalonOrgId, viewer: string) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* AvalonSchedules.anchorZone(orgId, { personId: viewer });
  const now = yield* Clock.currentTimeMillis;
  const host = AvalonSchedules.hostTimeZone();
  const leads = yield* leadsOf(sql, orgId);
  const rows = yield* AvalonSchedules.listScheduleStates(sql, orgId);
  const controls = new Map(
    (yield* sql<{ id: string; pausedAt: number | null; note: string | null }>`
        SELECT id, paused_at AS "pausedAt", note FROM avalon_scheduled_control
        WHERE org_id = ${orgId} AND paused_at IS NOT NULL`).map(
      (control) => [control.id, control] as const,
    ),
  );
  const checkIns = [];
  for (const { row, task, on, live, setupMissing, nextRunAt } of rows) {
    if (row.checkIn !== 1 || row.deletedAt !== null) continue;
    // One a person asked for is their own routine: Scheduled itself holds its controls.
    if (
      (yield* personalSetter(sql, orgId, row.scheduleId, "schedule", row.sourceEvent)) ===
      row.saidBy
    )
      continue;
    const every = task === undefined ? undefined : AvalonSchedules.everyOf(task, row.looseAt);
    if (task === undefined || every === undefined) continue;
    const control = controls.get(scheduledId("native", row.scheduleId));
    const held = control !== undefined && heldAfterOutside(control);
    const own = inOwnerTime(every, row.ownerTime, zone, now, host);
    const anchor = yield* AvalonSchedules.scheduleZone(orgId, row);
    const covered = yield* coveredToday({
      orgId,
      scheduleId: row.scheduleId,
      days: inOwnerTime(every, row.ownerTime, anchor, now, host).days,
      on: live && !held,
      nextRunAt,
      zone: anchor,
      now,
    });
    const hidden = row.privateTo !== null && row.privateTo !== viewer;
    checkIns.push({
      scheduleId: row.scheduleId,
      title: hidden ? PRIVATE_SCHEDULE_TITLE : task.title,
      what: hidden ? "" : task.prompt,
      agentId: row.agentId,
      agentName: leads.find((lead) => lead.agentId === row.agentId)?.name ?? "A retired agent",
      at: own.at,
      days: own.days,
      around: AvalonSchedules.isAround(task, row.looseAt),
      // Its setter gone, it runs for nobody until someone turns it on again.
      on: on && !held && !setupMissing,
      ...(held && control.note !== null ? { pauseNote: control.note } : {}),
      runNowPending: yield* nativeTapPending(sql, row),
      ...(covered === undefined ? {} : { coveredToday: covered }),
    });
  }
  return {
    zone,
    checkIns: checkIns.toSorted((a, b) => a.at.localeCompare(b.at)),
    agents: leads.map((lead) => ({ agentId: AvalonAgentId.make(lead.agentId), name: lead.name })),
  };
});

const manager = Effect.fn("AvalonCheckIns.manager")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { person, teammate } = yield* viewerOf(people, orgId);
  if (
    teammate &&
    !(yield* holds(orgId, person.personId, "agents").pipe(Effect.mapError(() => ownerOnly)))
  )
    return yield* ownerOnly;
  return person;
});

export const list = Effect.fn("AvalonCheckIns.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* manager(people, orgId);
  return yield* read(orgId, viewer.personId);
}, unread);

export const save = Effect.fn("AvalonCheckIns.save")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCheckInSaveInput,
) {
  const person = yield* manager(people, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  const schedules = yield* AvalonSchedules.AvalonSchedules;
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* AvalonSchedules.anchorZone(input.orgId, { personId: person.personId });
  const existing =
    input.scheduleId === undefined
      ? undefined
      : yield* AvalonSchedules.readSchedule(sql, input.orgId, input.scheduleId);
  if (input.scheduleId !== undefined) {
    if (existing === undefined || existing.deletedAt !== null || existing.checkIn !== 1)
      return yield* invalid("That check-in is gone. Reopen Settings to see the current list.");
    if (existing.agentId !== input.agentId)
      return yield* invalid("A check-in keeps its agent. Add a new one for a different agent.");
    if (
      (existing.privateTo !== null && existing.privateTo !== person.personId) ||
      (yield* personalSetter(
        sql,
        input.orgId,
        existing.scheduleId,
        "schedule",
        existing.sourceEvent,
      ))
    )
      return yield* invalid("This one is someone's own. They can change it in Scheduled.");
  }
  const lead = (yield* leadsOf(sql, input.orgId)).find((row) => row.agentId === input.agentId);
  if (lead === undefined) return yield* invalid("That agent isn't working here any more.");
  const scheduleId =
    existing?.scheduleId ??
    AvalonMemoryItemId.make(`checkin-${now.toString(36)}-${person.personId}`);
  const around = existing === undefined || existing.looseAt !== null;
  // It runs on its setter's word: whoever only changes it leaves it theirs while they may set one.
  const keeps =
    existing !== undefined &&
    (yield* ownerRoutineSetter(sql, input.orgId, existing.saidBy, existing.sourceEvent));
  const { every, ownerTime } = yield* keptTime(
    input.orgId,
    { agentId: lead.agentId, scheduleId },
    { at: input.at, days: input.days.toSorted((a, b) => a - b), zone },
    now,
    around,
  );
  yield* schedules.save({
    orgId: input.orgId,
    agentId: AvalonAgentId.make(lead.agentId),
    scheduleId,
    existing: existing !== undefined,
    chatId: existing?.chatId ?? AvalonChatId.make(lead.chatId),
    sourceEvent: checkInSource(input.orgId),
    saidBy: keeps ? existing.saidBy : person.personId,
    title: input.title,
    prompt: input.what,
    every,
    ownerTime,
    around,
    checkIn: true,
    now,
  });
  return yield* read(input.orgId, person.personId);
}, unread);

export const act = Effect.fn("AvalonCheckIns.act")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCheckInActInput,
) {
  const viewer = yield* manager(people, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const row = yield* AvalonSchedules.readSchedule(sql, input.orgId, input.scheduleId);
  if (row === undefined || row.deletedAt !== null || row.checkIn !== 1)
    return yield* invalid("That check-in is gone. Reopen Settings to see the current list.");
  const where = sql`org_id = ${input.orgId} AND task_id = ${row.taskId} AND deleted_at IS NULL`;
  switch (input.action) {
    case "run_now":
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const [current] = yield* scheduleRows(sql, input.orgId, {
            id: scheduledId("native", input.scheduleId),
            includeCheckIns: true,
          });
          if (!current) return yield* invalid("That check-in is no longer available.");
          if (current.setupMissing === 2)
            return yield* invalid("This check-in is on hold while its agent is retired.");
          if (paused(current))
            return yield* invalid(
              "This check-in is paused, so turn it on in Scheduled before running it.",
            );
          if (current.runState === "running")
            return yield* invalid("This check-in is already running.");
          if (
            current.runState ||
            current.waitingUntil !== null ||
            (yield* nativeTapPending(sql, row))
          )
            return yield* invalid("This check-in is already queued.");
          yield* sql`UPDATE avalon_schedules SET run_now_at = ${now}
          WHERE ${where} AND run_now_at IS NULL`;
        }),
      );
      break;
    case "turn_off":
      yield* sql`UPDATE avalon_schedules SET pending_enabled = 0, updated_at = ${now} WHERE ${where}`;
      break;
    case "turn_on":
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const [current] = yield* scheduleRows(sql, input.orgId, {
            id: scheduledId("native", input.scheduleId),
            reader: viewer.personId,
            includeCheckIns: true,
          });
          if (!current) return yield* invalid("That check-in is no longer available.");
          if (current.setupMissing === 2)
            return yield* invalid("This check-in is on hold while its agent is retired.");
          if (heldAfterOutside(current)) {
            const access = yield* personAccess(sql, input.orgId, viewer.personId);
            if (
              access === undefined ||
              !canResume({ personId: viewer.personId, access: access.access }, current)
            )
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "You can't lift this scheduled pause.",
              });
            yield* resumeSchedule(sql, input.orgId, current, now);
          }
          if (current.setupMissing === 1) {
            // Its words may come from its maker's own mail: nobody else runs them as theirs.
            if (
              row.privateTo !== null ||
              (yield* personalSetter(sql, input.orgId, row.scheduleId, "schedule", row.sourceEvent))
            )
              return yield* invalid("This one is someone's own. They can change it in Scheduled.");
            yield* sql`UPDATE avalon_schedules SET said_by = ${viewer.personId},
              source_event = ${checkInSource(input.orgId)} WHERE ${where}`;
          }
          yield* sql`UPDATE avalon_schedules SET pending_enabled = 1, updated_at = ${now} WHERE ${where}`;
        }),
      );
      break;
    case "remove":
      yield* sql`UPDATE avalon_schedules SET deleted_at = ${now}, updated_at = ${now} WHERE ${where}`;
      break;
    case "numbers_on":
    case "numbers_off":
      // Figures are now chosen by each Space's own brief definition, not a check-in switch.
      break;
  }
  return yield* read(input.orgId, viewer.personId);
}, unread);

/** This person's own morning page, as Settings shows it, in their zone; none for who gets none. */
const pageOf = Effect.fn("AvalonBriefs.page")(function* (orgId: AvalonOrgId, personId: string) {
  const [reader] = yield* pageReaders(orgId, personId);
  if (reader === undefined) return undefined;
  const { at, days, on } = morningOf(reader.hours, reader.morning, yield* workingDays(orgId));
  return {
    zone: validZone(reader.zone) ?? (yield* ownerZone(orgId)),
    morning: reader.morning,
    brief: { kind: "morning" as const, at, days: [...days], around: false, on, page: true },
  };
});

/**
 * The seeded check-ins this person receives, as their briefs: those whose agent posts to them.
 * Whoever gets none of those may get Avalon Flow's own morning page instead (`pageReaders`).
 */
const briefsOf = Effect.fn("AvalonBriefs.read")(function* (orgId: AvalonOrgId, personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* AvalonSchedules.anchorZone(orgId, { personId });
  const now = yield* Clock.currentTimeMillis;
  const host = AvalonSchedules.hostTimeZone();
  const briefs = [];
  const schedules = yield* AvalonSchedules.listScheduleStates(sql, orgId);
  for (const kind of BRIEF_SLUGS) {
    const schedule = schedules.find((entry) => entry.row.scheduleId === `checkin-${kind}`);
    if (schedule === undefined) continue;
    const { row, task, on, live, nextRunAt, ownerPersonId } = schedule;
    if (
      row.deletedAt !== null ||
      row.checkIn !== 1 ||
      ownerPersonId === null ||
      !ownsAgent({ ownerPersonId }, personId)
    )
      continue;
    const every = task === undefined ? undefined : AvalonSchedules.everyOf(task, row.looseAt);
    if (task === undefined || every === undefined) continue;
    const own = inOwnerTime(every, row.ownerTime, zone, now, host);
    const anchor = yield* AvalonSchedules.scheduleZone(orgId, row);
    briefs.push({
      kind,
      at: own.at,
      days: own.days,
      around: AvalonSchedules.isAround(task, row.looseAt),
      on,
      coveredToday: yield* coveredToday({
        orgId,
        scheduleId: row.scheduleId,
        days: inOwnerTime(every, row.ownerTime, anchor, now, host).days,
        on: live,
        nextRunAt,
        zone: anchor,
        now,
      }),
      row,
      task,
    });
  }
  return { zone, briefs };
});

const shown = Effect.fn("AvalonBriefs.shown")(function* (orgId: AvalonOrgId, personId: string) {
  const read = yield* briefsOf(orgId, personId);
  const page = read.briefs.length === 0 ? yield* pageOf(orgId, personId) : undefined;
  if (page !== undefined) return { zone: page.zone, briefs: [page.brief] };
  return {
    zone: read.zone,
    briefs: read.briefs.map(({ kind, at, days, around, on, coveredToday }) => ({
      kind,
      at,
      days,
      around,
      on,
      ...(coveredToday === undefined ? {} : { coveredToday }),
    })),
  };
});

export const briefs = Effect.fn("AvalonBriefs.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { person } = yield* viewerOf(people, orgId);
  return yield* shown(orgId, person.personId);
}, unread);

export const saveBrief = Effect.fn("AvalonBriefs.save")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBriefSaveInput,
) {
  const { person } = yield* viewerOf(people, input.orgId);
  const mine = yield* briefsOf(input.orgId, person.personId);
  const own = mine.briefs;
  const page =
    own.length === 0 && input.kind === "morning"
      ? yield* pageOf(input.orgId, person.personId)
      : undefined;
  const brief = page?.brief ?? own.find((one) => one.kind === input.kind);
  if (brief === undefined)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "That brief isn't yours to change.",
    });
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const taken = (field: "at" | "days" | "on") =>
    input.changed === undefined || input.changed.includes(field);
  const at = taken("at") ? input.at : brief.at;
  const days = taken("days") ? input.days.toSorted((a, b) => a - b) : brief.days;
  const on = taken("on") ? input.on : brief.on;
  if (!("row" in brief)) {
    const prior = decodeStoredMorning(page?.morning ?? null);
    const nextAt = taken("at") ? at : prior?.at;
    const nextDays = taken("days") ? days : prior?.days;
    if (at !== brief.at || days.join() !== brief.days.join() || on !== brief.on) {
      const overrides = {
        ...(nextAt === undefined ? {} : { at: nextAt }),
        ...(nextDays === undefined ? {} : { days: nextDays }),
      };
      yield* sql`UPDATE avalon_people SET morning_json = ${morningJson({ ...overrides, on, since: now })}
        WHERE org_id = ${input.orgId} AND person_id = ${person.personId}`;
    }
    return yield* shown(input.orgId, person.personId);
  }
  const { row, task } = brief;
  if (at !== brief.at || days.join() !== brief.days.join()) {
    const schedules = yield* AvalonSchedules.AvalonSchedules;
    const { every, ownerTime } = yield* keptTime(
      input.orgId,
      row,
      { at, days, zone: mine.zone },
      now,
      brief.around,
    );
    yield* schedules.save({
      orgId: input.orgId,
      agentId: row.agentId,
      scheduleId: row.scheduleId,
      existing: true,
      chatId: row.chatId,
      sourceEvent: `${STORED_ID.settings}briefs:${input.orgId}`,
      saidBy: person.personId,
      title: task.title,
      prompt: task.prompt,
      every,
      ownerTime,
      around: brief.around,
      checkIn: true,
      keepWording: true,
      now,
    });
  }
  if (on !== brief.on)
    yield* sql`UPDATE avalon_schedules SET pending_enabled = ${on ? 1 : 0}, updated_at = ${now}
      WHERE task_id = ${row.taskId} AND deleted_at IS NULL`;
  return yield* shown(input.orgId, person.personId);
}, unread);
