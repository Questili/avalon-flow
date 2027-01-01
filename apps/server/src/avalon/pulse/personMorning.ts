import { type AvalonOrgId, AvalonPersonId as PersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonPulseFact } from "@t3tools/contracts/avalonPulse";
import { avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { addDays } from "../dayText.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { validZone } from "../runtime/NotificationPolicy.ts";
import { shortHash } from "../shortHash.ts";
import {
  buildPersonMorning,
  formatMorningSections,
  hasLiveSpaces,
  type SpaceBriefFigureGroup,
} from "../spaceEngine/brief/index.ts";
import { waitFact } from "../spaceEngine/waits/facts.ts";
import { dueDayOf } from "../spaceEngine/waits/query.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { storedWorkHours } from "../triggers/quietHours.ts";
import { workingDays } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import { asideRecords, type Hold } from "./holds.ts";
import { noticeHolder } from "./holderNotice.ts";
import type { SenseContext } from "./senses/shared.ts";
import { HOUR_MS } from "../durations.ts";
import { markCounted, markTold, toldKeys, untold } from "./told.ts";
import { stoppedFor } from "./unread.ts";

/**
 * A person's own morning brief, written by Avalon Flow from live Spaces at the start of their day:
 * what waits on them, plus brief figures for owners. Quiet when there is nothing to say; once a day.
 */

const DEFAULT_AT = "08:00";
/** After the start of their day, how long a page that couldn't go yet (quiet, away) may still go. */
const WINDOW_MS = 6 * HOUR_MS;
const SHOWN = 8;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const morningKey = (day: string) => `person-morning:${day}`;

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

interface Candidate {
  readonly personId: string;
  readonly zone: string | null;
  readonly hours: string | null;
  readonly morning: string | null;
}

/** `avalon_people.morning_json`: the page as its person set it, since `since` (epoch ms). */
const StoredMorning = Schema.Struct({
  at: Schema.optional(Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
  days: Schema.optional(
    Schema.Array(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(6)),
    ).check(Schema.isMinLength(1)),
  ),
  on: Schema.Boolean,
  since: Schema.optional(Schema.Number),
});
export type StoredMorning = typeof StoredMorning.Type;
const decodeMorning = Schema.decodeUnknownOption(Schema.fromJsonString(StoredMorning));
export const morningJson = Schema.encodeSync(Schema.fromJsonString(StoredMorning));
export const decodeStoredMorning = (raw: string | null) =>
  raw === null ? undefined : Option.getOrUndefined(decodeMorning(raw));

/**
 * When a person's page comes: as they set it, else at their working hours' start on their working
 * days, else 08:00 on the company's. A setting's `since` keeps a time already past that day for the next.
 */
export const morningOf = (
  hoursJson: string | null,
  morningJson: string | null,
  companyDays: ReadonlyArray<number>,
) => {
  const set = decodeStoredMorning(morningJson);
  const hours = storedWorkHours(hoursJson);
  const base =
    hours === undefined || hours.days.length === 0
      ? { at: DEFAULT_AT, days: companyDays }
      : { at: hours.start, days: hours.days };
  return {
    at: set?.at ?? base.at,
    days: set?.days ?? base.days,
    on: set?.on ?? true,
    ...(set?.since === undefined ? {} : { since: set.since }),
  };
};

/** The page due for this person at `at`: its day and the minute it was set for, else undefined. */
const morningStart = (
  morning: {
    readonly at: string;
    readonly days: ReadonlyArray<number>;
    readonly on?: boolean;
    readonly since?: number | undefined;
  },
  zone: string,
  at: number,
) => {
  if (morning.on === false) return undefined;
  const parts = avalonWhenParts(at, zone);
  const day = DAY_NAMES.indexOf(parts.weekday);
  if (!morning.days.includes(day)) return undefined;
  const elapsed = (parts.hour * 60 + parts.minute - minutes(morning.at)) * 60_000;
  if (elapsed < 0 || elapsed >= WINDOW_MS) return undefined;
  const start = at - (at % 60_000) - elapsed;
  return morning.since !== undefined && start < morning.since
    ? undefined
    : { day: parts.isoDay, start };
};

/** The day whose page is due for this person at `at`, or undefined outside its window. */
export const morningDue = (morning: Parameters<typeof morningStart>[0], zone: string, at: number) =>
  morningStart(morning, zone, at)?.day;

/**
 * Who gets Avalon Flow's morning page (`only`: just this person). Whoever has an agent of their
 * own reads its check-in instead; the rest get a morning page whenever the company has live Spaces.
 */
export const pageReaders = Effect.fn("AvalonPulse.pageReaders")(function* (
  orgId: AvalonOrgId,
  only?: string,
) {
  if (!(yield* hasLiveSpaces(orgId))) return [];
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Candidate>`SELECT p.person_id AS "personId", p.time_zone AS zone,
      p.work_hours_json AS hours, p.morning_json AS morning FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      AND ${only === undefined ? sql`1 = 1` : sql`p.person_id = ${only}`}
      AND NOT EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = p.org_id
        AND a.owner_person_id = p.person_id AND a.retired_at IS NULL)
    ORDER BY p.person_id`;
});

/** Whether someone's page minute fell after `from`, up to `to`: the pulse runs then, not later. */
export const pageMinuteSince = Effect.fn("AvalonPulse.pageMinuteSince")(function* (
  orgId: AvalonOrgId,
  from: number,
  to: number,
) {
  const people = yield* pageReaders(orgId);
  if (people.length === 0) return false;
  const zone = yield* ownerZone(orgId);
  const days = yield* workingDays(orgId);
  return people.some((person) => {
    const due = morningStart(
      morningOf(person.hours, person.morning, days),
      validZone(person.zone) ?? zone,
      to,
    );
    return due !== undefined && due.start > from;
  });
});

/** After its minute, how long a reminder waits for the page that will say the same. */
const PAGE_GRACE_MS = 15 * 60_000;

/** Whether this person's morning page is about to go, so what it names isn't sent beside it. */
export const pageComing = Effect.fn("AvalonPulse.pageComing")(function* (
  orgId: AvalonOrgId,
  personId: string,
  zone: string,
  at: number,
) {
  const [person] = yield* pageReaders(orgId, personId);
  const days = yield* workingDays(orgId);
  const due =
    person === undefined
      ? undefined
      : morningStart(morningOf(person.hours, person.morning, days), zone, at);
  if (due === undefined || at - due.start >= PAGE_GRACE_MS) return false;
  const sql = yield* SqlClient.SqlClient;
  const sent = yield* sql`SELECT 1 FROM avalon_pulse_told WHERE org_id = ${orgId}
    AND person_id = ${personId} AND fact_key = ${morningKey(due.day)} LIMIT 1`;
  return sent.length === 0;
});

/** One morning page's body: only sections with something to say. */
const morningBody = (sections: {
  readonly needsYou: ReadonlyArray<string>;
  readonly figureGroups?: ReadonlyArray<SpaceBriefFigureGroup>;
  readonly amounts?: ReadonlyArray<string>;
  readonly comingUp: ReadonlyArray<string>;
}) => formatMorningSections(sections);

/**
 * Each person without an agent of their own whose day starts now gets their morning page once:
 * what waits on them across live Spaces (only what they haven't been told as it stands), plus
 * brief figures for owners. Quiet when there is nothing to say; never sent twice on the same day.
 */
export const morningPages = Effect.fn("AvalonPulse.morningPages")(function* (input: {
  readonly ctx: SenseContext;
  readonly holds: ReadonlyArray<Hold>;
}) {
  const { ctx } = input;
  const { orgId, at } = ctx;
  const sql = yield* SqlClient.SqlClient;
  const sent: Array<{ readonly personId: string; readonly day: string }> = [];
  if (ctx.chief === undefined) return sent;
  const people = yield* pageReaders(orgId);
  const days = yield* workingDays(orgId);
  for (const person of people) {
    const zone = validZone(person.zone) ?? ctx.zone;
    const morning = morningOf(person.hours, person.morning, days);
    const day = morningDue(morning, zone, at);
    if (day === undefined) continue;
    const [done] = yield* sql`SELECT 1 FROM avalon_pulse_told WHERE org_id = ${orgId}
      AND person_id = ${person.personId} AND fact_key = ${morningKey(day)} LIMIT 1`;
    if (done !== undefined) continue;
    // Their own page minute may lie outside their hours; quiet hours and being away still stand.
    const hold = yield* personHoldNow(orgId, PersonId.make(person.personId), at);
    const set = decodeStoredMorning(person.morning);
    if (
      hold !== undefined &&
      (hold !== "off" || (set?.at === undefined && set?.days === undefined))
    )
      continue;

    const personId = PersonId.make(person.personId);
    const owner = yield* ownerLevel(orgId, personId);
    const brief = yield* buildPersonMorning({ orgId, personId, owner, at, zone });
    const recordIds = [
      ...brief.needsYou.map(({ item }) => item.id),
      ...brief.comingUp.map(({ item }) => item.id),
    ];
    const held =
      recordIds.length === 0
        ? new Set<string>()
        : asideRecords({ holds: input.holds, personId, recordIds });

    const stopped = yield* stoppedFor(orgId, personId, at);
    const activeNeeds = brief.needsYou.filter(
      ({ item }) => !held.has(item.id) && stopped(item.id, item.by ?? item.asked) === undefined,
    );

    const factOf = ({ item, line }: (typeof brief.needsYou)[number]): AvalonPulseFact => ({
      ...waitFact(item, at, zone, line),
      handled: null,
    });
    const waitFacts = activeNeeds.map(factOf);
    // What is due tomorrow is told once: here, or by the reminder if that went first.
    const tomorrow = addDays(day, 1);
    const coming = brief.comingUp
      .filter(
        ({ item }) => !held.has(item.id) && stopped(item.id, item.by ?? item.asked) === undefined,
      )
      .map((one) => ({ ...one, fact: factOf(one) }));
    const heard = yield* toldKeys({
      orgId,
      personId,
      keys: coming.map(({ fact }) => fact.key),
      at,
      zone,
    });
    const activeComing = coming.filter(({ fact }) => !heard.has(fact.key));

    const freshKeys = new Set(
      (yield* untold({
        orgId,
        personId,
        facts: waitFacts,
        at,
        zone,
        anyState: true,
      })).map((fact) => fact.key),
    );
    const untoldNeeds = activeNeeds.filter((_, index) => freshKeys.has(waitFacts[index]!.key));
    const untoldFacts = waitFacts.filter((fact) => freshKeys.has(fact.key));

    // What is only coming up fills a page out. It is no reason to send one, or the same page would
    // come every morning until its day.
    const news =
      untoldNeeds.length > 0 ||
      brief.figureGroups.length > 0 ||
      brief.amounts.length > 0 ||
      activeComing.some(({ item }) => dueDayOf(item) === tomorrow);
    if (!news) {
      yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
        VALUES (${orgId}, ${personId}, ${morningKey(day)}, 'none', ${day}, ${at})
        ON CONFLICT DO NOTHING`;
      continue;
    }

    const messageId = yield* noticeHolder({
      orgId,
      personId,
      agentId: ctx.chief,
      body: morningBody({
        needsYou: untoldNeeds.map((one) => one.line),
        figureGroups: brief.figureGroups,
        amounts: brief.amounts,
        comingUp: activeComing.map((one) => one.line),
      }),
      key: shortHash(`${orgId}\0${personId}\0morning\0${day}`, 32),
    });
    if (messageId === undefined) continue;
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${orgId}, ${personId}, ${morningKey(day)}, ${messageId}, ${day}, ${at})
      ON CONFLICT DO NOTHING`;
    yield* markTold({
      orgId,
      personId,
      eventId: messageId,
      // Named as coming tomorrow, so no reminder says it again today.
      facts: [
        ...untoldFacts.slice(0, SHOWN),
        ...activeComing
          .slice(0, SHOWN)
          .filter(({ item }) => dueDayOf(item) === tomorrow)
          .map(({ fact }) => fact),
      ],
      at,
      zone,
    });
    yield* markCounted({
      orgId,
      personId,
      eventId: messageId,
      facts: untoldFacts.slice(SHOWN),
      at,
      zone,
    });
    sent.push({ personId, day });
  }
  return sent;
});
