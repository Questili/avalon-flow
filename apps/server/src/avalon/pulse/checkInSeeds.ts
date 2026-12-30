import { AvalonAgentId, AvalonChatId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId, type MemoryItemEvery } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { hostEvery, movedTo, turned } from "../triggers/ownClock.ts";
import { workingDays } from "../work/companyProfile.ts";

const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
// These fixed check-ins are offered in the owner's time; only Morning check-in starts on.
const CHECK_IN_SEEDS = [
  {
    slug: "morning",
    title: "Morning check-in",
    at: "09:30",
    days: EVERY_DAY,
    what: "Morning check-in: look over what needs attention and what came in since the last check-in, and move what you can.",
  },
  {
    slug: "afternoon",
    title: "Afternoon check-in",
    at: "15:30",
    days: WEEKDAYS,
    what: "Afternoon check-in: look over what needs attention and what came in since the last check-in, and move what you can.",
  },
  {
    slug: "weekly",
    title: "Weekly brief",
    at: "09:00",
    days: [1],
    what: "Weekly brief: in one short message, tell the owner what slipped last week, what is due this week and what needs their decision.",
  },
  {
    slug: "evening",
    title: "Evening summary",
    at: "18:30",
    days: WEEKDAYS,
    what: "Evening summary: tell the owner what got done today, what moved and what is still open and carries to tomorrow.",
  },
] as const;

/** Where Avalon puts a default on: its Monday to Friday is the company's working week, its Monday that week's first day. */
const daysOf = (seed: (typeof CHECK_IN_SEEDS)[number], work: ReadonlyArray<number>) =>
  seed.slug === "weekly"
    ? [work.find((day) => !work.includes((day + 6) % 7)) ?? 1]
    : seed.days === WEEKDAYS
      ? work
      : seed.days;

/** The seeded check-ins a person sets in Settings as their briefs, by `checkin-<slug>`. */
export const BRIEF_SLUGS = ["morning", "afternoon", "evening"] as const;
export type BriefSlug = (typeof BRIEF_SLUGS)[number];
export const SEEDED_CHECK_IN_IDS = CHECK_IN_SEEDS.map((seed) => `checkin-${seed.slug}`);

const offsetMinutes = (zone: string, at: number) =>
  DateTime.zonedOffset(DateTime.makeZonedUnsafe(at, { timeZone: zone })) / 60_000;

/** A time of day in one zone as another's clock had it at `then`; days move across midnight. */
const turnedAt = (
  at: string,
  days: ReadonlyArray<number>,
  from: string,
  to: string,
  then: number,
) => {
  const [hours, minutes] = at.split(":").map(Number);
  const shifted = hours! * 60 + minutes! + offsetMinutes(to, then) - offsetMinutes(from, then);
  const dayShift = Math.floor(shifted / 1440);
  const inDay = ((shifted % 1440) + 1440) % 1440;
  return {
    at: `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`,
    days: days.map((day) => (((day + dayShift) % 7) + 7) % 7).toSorted((a, b) => a - b),
  };
};

/** An owner-time slot on the host's clock, which native tasks run on, for its next run. */
export const onHostClock = (
  at: string,
  days: ReadonlyArray<number>,
  ownerZoneId: string,
  hostZone: string,
  now: number,
  around = false,
): MemoryItemEvery => {
  const own = { at, days: [...days] };
  return (
    hostEvery(own, ownerZoneId, hostZone, now, around) ?? turned(own, ownerZoneId, hostZone, now)
  );
};

/**
 * A native schedule in its person's own time (`anchorZone`): the time they said
 * (`owner_time_json`) while the task still runs where Avalon put it and it was said in this zone,
 * else its host time turned to their zone, as it reads there on its next run.
 */
export const inOwnerTime = (
  host: { readonly at: string; readonly days: ReadonlyArray<number> },
  kept: string | null,
  ownerZoneId: string,
  now: number,
  hostZone = AvalonSchedules.hostTimeZone(),
) => {
  const own =
    kept === null ? undefined : Option.getOrUndefined(AvalonSchedules.decodeOwnerTime(kept));
  return own !== undefined &&
    (own.zone === undefined || own.zone === ownerZoneId) &&
    own.host.at === host.at &&
    own.host.days.join() === host.days.join()
    ? { at: own.at, days: own.days }
    : turned({ at: host.at, days: [...host.days] }, hostZone, ownerZoneId, now);
};

const seedSource = (orgId: AvalonOrgId) => `${STORED_ID.seed}check-ins:${orgId}`;
/** Days an earlier build seeded a default on: a row still on them was never given its own. */
const EARLIER_DAYS: Partial<Record<string, ReadonlyArray<number>>> = { morning: WEEKDAYS };
const minutesOf = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3));
/**
 * The host days a default could have been put on, as its stored host time says: each shift from
 * `seedAt` to `hostAt` a real zone could make on this host (UTC-12 to UTC+14, an hour's slack for
 * a clock change since) moves the days across midnight with it.
 */
const daysAt = (
  seedAt: string,
  days: ReadonlyArray<number>,
  hostAt: string,
  hostOffset: number,
) => {
  const moved = (((minutesOf(hostAt) - minutesOf(seedAt)) % 1440) + 1440) % 1440;
  return [moved - 1440, moved, moved + 1440]
    .filter((shift) => shift >= hostOffset - 15 * 60 && shift <= hostOffset + 13 * 60)
    .map((shift) => {
      const by = Math.floor((minutesOf(seedAt) + shift) / 1440);
      return days
        .map((day) => (((day + by) % 7) + 7) % 7)
        .toSorted((a, b) => a - b)
        .join();
    });
};

/**
 * The zone a schedule's own words name with its time ("at 15:00 Berlin"), where that time is the
 * one it was saved at: said in Berlin, and stored turned to UTC while no zone could be named.
 */
const zoneInWords = (words: string, said: { at: string; zone: string }, savedAt: number) => {
  const times = [...words.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)].map(
    ([, hours, minutes]) => `${hours!.padStart(2, "0")}:${minutes}`,
  );
  if (times.length === 0) return undefined;
  const text = words.toLowerCase();
  const found = Intl.supportedValuesOf("timeZone").flatMap((zone) => {
    const city = zone.split("/").at(-1)!.replaceAll("_", " ").toLowerCase();
    if (
      !text
        .split(city)
        .slice(1)
        .some((after) => !/^\p{L}/u.test(after))
    )
      return [];
    return times
      .filter((at) => turnedAt(at, [], zone, said.zone, savedAt).at === said.at)
      .map((at) => ({ at, zone }));
  });
  return found.length === 1 ? found[0] : undefined;
};

/**
 * Keeps each check-in its person hasn't moved at its time in their zone (`anchorZone`) now, across
 * a clock change or a move. One moved in chat or on T3's screen stays put: a default's days must
 * be as Avalon put them, for this host and zone or by its own host time; a Settings one's, as Avalon
 * last wrote.
 */
export const followOwnerZone = Effect.fn("AvalonPulse.followOwnerZone")(function* (
  orgId: AvalonOrgId,
  schedules: AvalonSchedules.AvalonSchedules["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const host = AvalonSchedules.hostTimeZone();
  const work = yield* workingDays(orgId);
  for (const seed of CHECK_IN_SEEDS) {
    const row = yield* AvalonSchedules.readSchedule(sql, orgId, `checkin-${seed.slug}`);
    if (row === undefined || row.deletedAt !== null || row.sourceEvent !== seedSource(orgId))
      continue;
    const zone = yield* AvalonSchedules.anchorZone(orgId, row);
    const task = yield* AvalonSchedules.readNativeTask(sql, row.taskId);
    if (task === undefined || row.looseAt === null) continue;
    const current = AvalonSchedules.everyOf(task, row.looseAt);
    if (current === undefined || current.at !== row.looseAt) continue;
    const owner =
      row.ownerTime === null
        ? undefined
        : Option.getOrUndefined(AvalonSchedules.decodeOwnerTime(row.ownerTime));
    if (owner !== undefined) {
      if (current.at !== owner.host.at || current.days.join() !== owner.host.days.join()) continue;
    } else {
      const seeded = [seed.days, EARLIER_DAYS[seed.slug] ?? seed.days, daysOf(seed, work)].flatMap(
        (days) => [
          turnedAt(seed.at, days, zone, host, now).days.join(),
          ...daysAt(seed.at, days, current.at, offsetMinutes(host, now)),
        ],
      );
      if (!seeded.includes(current.days.join())) continue;
    }
    const own = { at: seed.at, days: [...daysOf(seed, work)], zone };
    const effective = { ...task, enabled: row.pendingEnabled ?? task.enabled };
    const every = movedTo(
      AvalonSchedules.ownClockOf(row, task),
      effective,
      own,
      host,
      now,
      true,
      true,
    );
    if (every === undefined) continue;
    if (
      every.at === current.at &&
      every.days.join() === current.days.join() &&
      (owner === undefined || (owner.zone === zone && owner.days.join() === own.days.join()))
    )
      continue;
    yield* schedules.save({
      orgId,
      agentId: row.agentId,
      scheduleId: row.scheduleId,
      existing: true,
      chatId: row.chatId,
      sourceEvent: row.sourceEvent,
      saidBy: row.saidBy,
      title: task.title,
      prompt: task.prompt,
      every,
      ownerTime: own,
      around: true,
      checkIn: true,
      keepWording: true,
      now,
    });
  }
  for (const row of yield* AvalonSchedules.listSchedules(sql, orgId)) {
    const owner =
      row.ownerTime === null
        ? undefined
        : Option.getOrUndefined(AvalonSchedules.decodeOwnerTime(row.ownerTime));
    if (owner === undefined || row.deletedAt !== null) continue;
    const task = yield* AvalonSchedules.readNativeTask(sql, row.taskId);
    const current = task === undefined ? undefined : AvalonSchedules.everyOf(task, row.looseAt);
    if (task === undefined || current === undefined) continue;
    if (current.at !== owner.host.at || current.days.join() !== owner.host.days.join()) continue;
    const words =
      owner.named !== true && owner.zone === "UTC"
        ? zoneInWords(`${task.title} ${task.prompt}`, { at: owner.at, zone: "UTC" }, row.createdAt)
        : undefined;
    const named = words !== undefined || owner.named === true;
    const zone = words?.zone ?? (yield* AvalonSchedules.scheduleZone(orgId, row));
    const own =
      words === undefined
        ? { at: owner.at, days: owner.days }
        : turnedAt(owner.at, owner.days, "UTC", zone, row.createdAt);
    const around = AvalonSchedules.isAround(task, row.looseAt);
    const every = movedTo(
      AvalonSchedules.ownClockOf(row, task),
      { ...task, enabled: row.pendingEnabled ?? task.enabled },
      { at: own.at, days: [...own.days], zone },
      host,
      now,
      around,
      row.checkIn === 1,
    );
    if (every === undefined) continue;
    if (
      every.at === current.at &&
      every.days.join() === current.days.join() &&
      (owner.zone === undefined || owner.zone === zone)
    )
      continue;
    yield* schedules.save({
      orgId,
      agentId: row.agentId,
      scheduleId: row.scheduleId,
      existing: true,
      chatId: row.chatId,
      ...(row.audience === "shared" ? { audience: row.audience } : {}),
      sourceEvent: row.sourceEvent,
      saidBy: row.saidBy,
      title: task.title,
      prompt: task.prompt,
      every,
      ownerTime: { ...own, zone, ...(named ? { named } : {}) },
      around,
      checkIn: row.checkIn === 1,
      keepWording: true,
      now,
    });
  }
});

// Record both markers so an older backend also treats the check-ins as initialized.
const SEED_BATCHES = ["check-ins", "check-in-evening"] as const;

// Seeds the four check-ins once per company when its Chief of staff is ready.
export const seedCheckIns = Effect.fn("AvalonPulse.seedCheckIns")(function* (
  orgId: AvalonOrgId,
  schedules: AvalonSchedules.AvalonSchedules["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const [done] = yield* sql`SELECT 1 FROM avalon_pulse_seeds
    WHERE org_id = ${orgId} AND seed IN ${sql.in(SEED_BATCHES)} LIMIT 1`;
  if (done !== undefined) return true;
  const chief = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (chief === undefined) return false;
  const [owner] = yield* sql<{ personId: string }>`SELECT owner_person_id AS "personId"
    FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${chief.agentId}`;
  if (owner === undefined) return false;
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* AvalonSchedules.anchorZone(orgId, { agentId: chief.agentId });
  const work = yield* workingDays(orgId);
  for (const seed of CHECK_IN_SEEDS) {
    const scheduleId = AvalonMemoryItemId.make(`checkin-${seed.slug}`);
    if ((yield* AvalonSchedules.readSchedule(sql, orgId, scheduleId)) !== undefined) continue;
    yield* schedules.save({
      orgId,
      agentId: AvalonAgentId.make(chief.agentId),
      scheduleId,
      existing: false,
      startPaused: seed.slug !== "morning",
      chatId: AvalonChatId.make(chief.ownerChatId),
      sourceEvent: seedSource(orgId),
      saidBy: owner.personId,
      title: seed.title,
      prompt: seed.what,
      every: onHostClock(
        seed.at,
        daysOf(seed, work),
        zone,
        AvalonSchedules.hostTimeZone(),
        now,
        true,
      ),
      ownerTime: { at: seed.at, days: [...daysOf(seed, work)], zone },
      around: true,
      checkIn: true,
      now,
    });
  }
  yield* sql`INSERT INTO avalon_pulse_seeds (org_id, seed, seeded_at)
    VALUES (${orgId}, ${SEED_BATCHES[0]}, ${now}), (${orgId}, ${SEED_BATCHES[1]}, ${now})
    ON CONFLICT (org_id, seed) DO NOTHING`;
  return true;
});
