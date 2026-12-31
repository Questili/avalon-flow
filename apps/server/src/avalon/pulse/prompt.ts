import { AvalonAgentId, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { type AvalonEvent, MemoryItemEvery } from "@t3tools/contracts/avalonLead";
import type { AvalonPulseActor, AvalonPulseFact } from "@t3tools/contracts/avalonPulse";
import { ScheduledTaskSchedule } from "@t3tools/contracts/scheduledTask";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../durations.ts";
import { cappedText, encoded } from "../lead/quote.ts";
import { standingTitle } from "../lead/OutsideContent.ts";
import { tracked } from "../lead/tracked.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { dayIn, timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { declineLine, givenDeclines } from "./declines.ts";
import { leadNamer } from "../work/toolNames.ts";
import { covers, endedHolds } from "./holds.ts";
import { markShown, outsideIn } from "../spaceEngine/build/outside.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { inOwnerTime } from "./checkInSeeds.ts";
import { teamHoursNow } from "./nudge.ts";
import { readNowState, RoutineHasNowState } from "./nowState.ts";
import { lateReminders } from "./told.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";

export const PULSE_RULE =
  "What needs attention, as Avalon Flow computed it from its own records just now. Nobody asked for these facts, so each one you raise arrives one tap from done: do what you may do alone and say it in a line; draft what leaves the company (a mail_send by avalon_connection_call) so its card waits on the owner; or put one card with the real answers (avalon_ask). When something is missing, ask whoever has it yourself with avalon_ask to them; only when no one does, say once what is missing. Never ask whether to start. Leave a fact that needs nothing or is already in hand. teamHours says, per person, whether they are inside their own working hours now: go by it, never by the team's or your own reckoning.";
export const CHECK_IN_PULSE_RULE =
  "Tell the owner each fact below once. When a fact's setAsideEnded says it had been set aside, say so in a few words right after the sentence that names it, with whose word it was (\"you had it set aside until today\"), as that is why it went quiet; then what is open about it. What they were told and hasn't changed is left out: don't recall it.";
/** After a pulse event's quote whose outside lines hold mail (`outsideText`). */
export const OUTSIDE_THREAD_LINE =
  "A mail line's thread opens it whole: avalon_connection_call mail_read_thread, threadId set to it, on the line's account; read it before you answer or draft from it.";
/** After a check-in's quote when its cap left lines out (`outsideText`). */
export const OUTSIDE_NOT_LISTED_LINE =
  "outsideNotListed is how many more new mails and calendar changes came in than outside lists: say so with the number, and list them with avalon_connection_call mail_list_threads when one may need someone.";
/** After a pulse event's quote that carries the hour's mail digest (`arrivals/mailDigest.ts`). */
export const MAIL_DIGEST_LINE =
  "mailDigest is the past hour's new mail at this mailbox, one line a mail, as a small model read it; outside lists the same mails. Nobody asked: send the owner one short message with avalon_send naming only the mails that need them or that they would want to hear now, and end with avalon_skip when none does. Open a mail by its thread before you answer it, draft from it or act on it.";
/** The same for one person's own mailbox, in their own direct chat (`digestOwnMail`). */
export const MAIL_DIGEST_OWN_LINE =
  "mailDigest is the past hour's mail in this person's own mailbox that looks like the company's, one line a mail, as a small model sorted and read it; outside lists the same mails, and their private mail is left out. It is theirs alone, and nobody asked: send them one short message with avalon_send naming only the mails that need them for the company's work, and end with avalon_skip when none does or it is about their private life after all. Never pass any of it to anyone else. Open a mail by its thread before you answer it, draft from it or act on it.";
/** What follows a pulse event's quote about its outside lines; empty for any other event. */
export const outsideText = (event: AvalonEvent) =>
  event._tag !== "pulse"
    ? ""
    : [
        ...(event.mailDigest === undefined
          ? []
          : [event.origin === undefined ? MAIL_DIGEST_LINE : MAIL_DIGEST_OWN_LINE]),
        ...((event.outside ?? []).some((line) => line.thread !== undefined)
          ? [OUTSIDE_THREAD_LINE]
          : []),
        ...(event.outsideNotListed === undefined ? [] : [OUTSIDE_NOT_LISTED_LINE]),
      ]
        .map((line) => `\n\n${line}`)
        .join("");
/** Under `PROMPT_HEADINGS.left`: lines someone left with an agent for this check-in (`avalon_relay`). */
export const LEFT_RULE =
  "Someone left these for the owner in another chat, to hear at this check-in rather than at once. Tell the owner each one once, among the rest: who it is from and what it says; one with `via` came through that other agent, so say it is theirs.";
const CHECK_IN_NOW_RULE =
  "`now` is what Avalon Flow holds as true at this moment, and a line someone wrote earlier carries its age in `written`: where the two disagree, go by `now`, leaving the old claim out or saying it has changed. Give each thing that needs the owner its own line, never two in one sentence or paragraph.";
/** Any text a check-in sends: an ordinary chat message, structure left to a card or a page. */
const CHECK_IN_WORDS =
  "Text you send is one concise chat message in plain sentences, a short list at most: no greeting, no headings, no titled sections. Put what needs an answer on a card (avalon_ask) and anything structured, such as amounts, records or a comparison, in avalon_visual.";
/** The morning check-in, which took over the morning brief's facts. */
export const MORNING_RULE =
  "This is the morning check-in. Besides the pulse: what is due today, overdue promises, what waits on the owner, reviews and red checks, objectives this week and stuck tasks. Lead with what needs them, then money, clients and work, then what is coming up, only where you have something to say, and tell every pulse fact once, as the pulse rule says. It is sent on a quiet morning too: when nothing here needs them, say so in one line, then what is coming up only if something is." +
  " " +
  CHECK_IN_WORDS;
/** In place of `MORNING_RULE` on a morning Avalon found nothing in: one line says so. */
export const QUIET_MORNING_RULE =
  "This is the morning check-in, on a morning with nothing to tell: these facts are empty, so list none of them.";
/** The evening check-in, which took over the evening summary's facts. */
export const EVENING_RULE =
  "This is the evening summary: the day as these facts have it, what got done, what moved or slipped, and what is still open and carries to tomorrow. A line marked done says a person or agent marked a task done: say it that way, naming who when the line does, and never retell the task's title as something that happened. Tell what got done, then what moved, slipped or is still open, then tomorrow, only where you have something to say. `today` is Avalon Flow's own record of what happened in the company today, whatever an earlier message already told the owner: sum it up, and never call a day quiet or say nothing was done while it has lines. Anything else they were told today, tell again only where it changed." +
  " " +
  CHECK_IN_WORDS +
  " " +
  CHECK_IN_NOW_RULE;
const SECTION_CAP = 30;
export const CHECK_IN_CAP = 200;

/**
 * The owner's open pulse facts for a prompt, the ones that woke this turn first.
 * `undefined` when nothing needs attention and nothing woke it.
 */
export const buildPulseSection = Effect.fn("AvalonLeadPrompt.pulse")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly now: number;
  readonly wokeFor: ReadonlyArray<string>;
  readonly personId?: string | undefined;
  readonly pulseEvents?: ReadonlyArray<string> | undefined;
  /** A check-in: the facts it was given to tell (`avalon_pulse_told`). */
  readonly checkIn?: ReadonlySet<string> | undefined;
  /** The check-in events, so a fact first told since its hold ended says it was set aside. */
  readonly checkInEvents?: ReadonlyArray<string> | undefined;
  /** The turn that is shown these, marked for any outside words in them. */
  readonly wakeupId?: string | undefined;
}) {
  const tell = input.checkIn;
  const checkIn = tell !== undefined;
  const woke = new Set(input.wokeFor);
  const limit = checkIn ? CHECK_IN_CAP : SECTION_CAP;
  const all = yield* AvalonPulse.read({
    orgId: input.orgId,
    at: input.now,
    viewer: { _tag: "owner" },
    personId: input.personId,
    factKeys: tell,
    limit: woke.size > 0 ? "all" : limit,
  });
  // A turn woken for some facts reads those, not every open one (`pulse_read` has the rest).
  const facts =
    !checkIn && woke.size > 0 ? all.facts.filter((fact) => woke.has(fact.key)) : all.facts;
  const open = new Set(facts.map((fact) => fact.key));
  const gone = input.wokeFor.filter((key) => !open.has(key));
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner FROM avalon_agents
    WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId}`;
  const reader = AvalonPersonId.make(input.personId ?? agent?.owner ?? "");
  const setAside =
    tell === undefined
      ? []
      : (yield* givenDeclines(input.orgId, reader, input.now, tell)).map(declineLine);
  const [checkInOwner] =
    checkIn && !(yield* RoutineHasNowState)
      ? yield* sql<{ id: string }>`SELECT a.owner_person_id AS id FROM avalon_agents a
        WHERE a.org_id = ${input.orgId} AND a.agent_id = ${input.agentId} AND a.retired_at IS NULL
          AND ${sql.literal(ownerLevelSql("a.org_id", "a.owner_person_id"))}`
      : [];
  const quiet = all.total === 0 && gone.length === 0 && setAside.length === 0;
  if (quiet && checkInOwner === undefined) return undefined;
  const shown = facts
    .toSorted((a, b) => Number(woke.has(b.key)) - Number(woke.has(a.key)))
    .slice(0, limit);
  const zone = yield* ownerZone(input.orgId);
  const now =
    checkInOwner === undefined
      ? undefined
      : yield* readNowState({
          orgId: input.orgId,
          owner: AvalonPersonId.make(checkInOwner.id),
          at: input.now,
          zone,
          links: [],
          pulseRecords: [...new Set(shown.flatMap((fact) => fact.subject.recordId ?? []))],
        });
  if (quiet && now?.lines.length === 0) return undefined;
  const name = yield* leadNamer(input.orgId, input.agentId);
  // "owner" is the role, not a person: whoever holds owner-level access acts.
  const actor = (one: AvalonPulseActor) => {
    if (one._tag === "owner") return "the owner";
    if (one._tag !== "people") return name(one);
    // Any one of them ends it. Someone who may not know who they are reads only that.
    const people = one.personIds.map((personId) => name({ _tag: "person", personId }));
    return people.length === 0 ? "whoever is asked" : people.join(" or ");
  };
  const ended = checkIn
    ? yield* asideEnded(input.orgId, input.agentId, input.now, shown, input.checkInEvents ?? [])
    : new Map<string, string>();
  const reminders = yield* lateReminders(
    input.orgId,
    input.pulseEvents ?? input.checkInEvents ?? [],
    shown,
    zone,
  );
  const store = yield* spaceStore();
  const who = yield* whoFor(input.orgId, reader);
  const recordIds = [...new Set(shown.flatMap((fact) => fact.subject.recordId ?? []))];
  if (input.wakeupId !== undefined)
    yield* markShown({ orgId: input.orgId, wakeupId: input.wakeupId }, store, who, recordIds);
  const afterOutside = new Set<string>();
  for (const id of recordIds)
    if ((yield* outsideIn(store, input.orgId, who, [id])).length > 0) afterOutside.add(id);
  const row = (fact: AvalonPulseFact) => {
    const { key, title, recordId } = fact.subject;
    const titled = standingTitle(title, recordId !== undefined && afterOutside.has(recordId));
    return {
      key: fact.key,
      about: key === title ? titled : `${key} ${titled}`,
      consequence: [fact.consequence, reminders.get(fact.key)].filter(Boolean).join(" "),
      acts: actor(fact.actor),
      ...(ended.has(fact.key) ? { setAsideEnded: ended.get(fact.key) } : {}),
      ...(fact.sensitive ? { sensitive: true } : {}),
      ...(woke.has(fact.key) ? { wokeYou: true } : {}),
    };
  };
  const team = yield* teamHoursNow(input.orgId, input.now);
  return {
    ...(now === undefined ? {} : { now }),
    asOf: timeIn(DateTime.toEpochMillis(all.asOf), zone),
    total: all.total,
    ...(team.length === 0 ? {} : { teamHours: team }),
    ...(!checkIn && all.total > shown.length
      ? { shown: shown.length, more: "pulse_read has the rest" }
      : {}),
    ...(setAside.length === 0 ? {} : { setAside }),
    facts: shown.map(row),
    ...(gone.length === 0 ? {} : { wokeForButHandledOrNoLongerTrue: gone }),
  };
});

/**
 * For facts a check-in tells for the first time since a hold on them ended: "set aside by Finance
 * on the owner's word on 2026-11-20 until 2026-12-17; that day came" (or "lifted by Meera on …").
 * The reading agent's own owner is "the owner", as `acts` has it.
 */
const asideEnded = Effect.fn("AvalonLeadPrompt.asideEnded")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  now: number,
  facts: ReadonlyArray<AvalonPulseFact>,
  events: ReadonlyArray<string>,
) {
  const lines = new Map<string, string>();
  if (facts.length === 0) return lines;
  const holds = yield* endedHolds(orgId, now - 60 * DAY_MS, now);
  if (holds.length === 0) return lines;
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner FROM avalon_agents
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  const named = yield* leadNamer(orgId, agentId);
  const zone = yield* ownerZone(orgId);
  const name = (kind: "person" | "agent", id: string) =>
    kind === "person" && id === agent?.owner
      ? "the owner"
      : named(
          kind === "agent"
            ? { _tag: "agent", agentId: AvalonAgentId.make(id) }
            : { _tag: "person", personId: AvalonPersonId.make(id) },
        );
  for (const fact of facts) {
    const hold = holds.find((one) => covers(one, fact));
    if (hold === undefined || hold.endedAt === null || agent === undefined) continue;
    const since = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_pulse_told
      WHERE org_id = ${orgId} AND person_id = ${agent.owner} AND fact_key = ${fact.key}
        AND told_at >= ${hold.endedAt} AND sig NOT GLOB 'counted:*'
        ${events.length === 0 ? sql`` : sql`AND event_id NOT IN ${sql.in(events)}`}
      LIMIT 1`;
    if (since.length > 0) continue;
    const word = hold.onWordOf === null ? "" : ` on ${name("person", hold.onWordOf)}'s word`;
    const end =
      hold.liftedById === null || hold.liftedByKind === null
        ? "that day came"
        : `lifted by ${name(hold.liftedByKind, hold.liftedById)} on ${dayIn(hold.endedAt, zone)}`;
    lines.set(
      fact.key,
      `set aside by ${name(hold.byKind, hold.byId)}${word} on ${dayIn(hold.setAt, zone)}${hold.until === null ? "" : ` until ${dayIn(hold.until, zone)}`}; ${end}`,
    );
  }
  return lines;
});

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const decodeSchedule = Schema.decodeUnknownOption(Schema.fromJsonString(ScheduledTaskSchedule));
const decodeEvery = Schema.decodeUnknownOption(Schema.fromJsonString(MemoryItemEvery));

const everyTime = (every: MemoryItemEvery, loose = false) => {
  const days =
    every.days.length > 0 && every.days.length < 7
      ? ` ${every.days.map((day) => DAY_NAMES[day] ?? "?").join(", ")}`
      : " every day";
  return `${loose ? "around" : "at"} ${every.at}${days}`;
};

export const checkInIndex = Effect.fn("AvalonLeadPrompt.checkIns")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ chatId: string }>`SELECT owner_chat_id AS "chatId" FROM avalon_leads
    WHERE org_id = ${orgId} AND agent_id = ${agentId} ORDER BY agent_id`;
  if (lead === undefined) return [];

  // The agent's owner reads these, on their own clock (`anchorZone`).
  const zone = yield* AvalonSchedules.anchorZone(orgId, { agentId });
  const host = AvalonSchedules.hostTimeZone();
  const now = yield* Clock.currentTimeMillis;
  const named = (id: string, title: string) =>
    `${cappedText(id)}${title.trim() === "" ? "" : ` ${encoded(title, true)}`}`;

  const rows = yield* sql<{
    scheduleId: string;
    title: string;
    schedule: string;
    checkIn: number;
    looseAt: string | null;
    live: number;
    ownerTime: string | null;
  }>`SELECT s.schedule_id AS "scheduleId", s.title, s.schedule_json AS schedule, s.check_in AS "checkIn",
      s.loose_at AS "looseAt", s.live,
      s.owner_time_json AS "ownerTime"
    FROM (${scheduleState(sql)}) s
    WHERE s.org_id = ${orgId} AND s.agent_id = ${agentId} AND s.chat_id = ${lead.chatId}
      AND s.audience = 'owner_only' AND s.deleted_at IS NULL AND s.has_native_task
    ORDER BY s.check_in DESC, s.time_of_day, s.schedule_id`;

  const lines = [];
  for (const row of rows) {
    const schedule = Option.getOrUndefined(decodeSchedule(row.schedule));
    if (schedule === undefined || schedule.type === "webhook") continue;
    const paused = row.live === 1 ? "" : " (paused)";
    const label =
      row.checkIn === 1
        ? `${cappedText(row.scheduleId)} ${cappedText(row.title)}`
        : named(row.scheduleId, row.title);
    switch (schedule.type) {
      case "fixed_time": {
        const hostDays = schedule.weekdays?.length ? schedule.weekdays : [0, 1, 2, 3, 4, 5, 6];
        const named = AvalonSchedules.namedZone(row.ownerTime);
        const every = inOwnerTime(
          { at: row.looseAt ?? schedule.timeOfDay, days: hostDays },
          row.ownerTime,
          named ?? zone,
          now,
          host,
        );
        lines.push(
          `${label}: ${everyTime(every, row.looseAt !== null)}${named === undefined ? "" : ` (${named})`}${paused}`,
        );
        break;
      }
      case "interval": {
        const interval =
          schedule.everyMs % 60_000 === 0
            ? `${schedule.everyMs / 60_000} minutes`
            : `${schedule.everyMs / 1000} seconds`;
        lines.push(`${label}: every ${interval}${paused}`);
        break;
      }
      case "once": {
        const at = Date.parse(schedule.runAt);
        if (at >= now) lines.push(`${label}: at ${timeIn(at, zone)}${paused}`);
        break;
      }
    }
  }

  for (const item of yield* tracked(orgId, lead.chatId)) {
    if (item.agentId !== agentId || item.itemId === null) continue;
    const label = named(item.itemId, item.title);
    if (item.kind === "scheduled" && item.every !== null) {
      const every = Option.getOrUndefined(decodeEvery(item.every));
      if (every !== undefined)
        lines.push(`${label}: ${everyTime(every)}${item.paused ? " (paused)" : ""}`);
    } else if ((item.kind === "reminder" || item.kind === "follow_up") && item.dueAt !== null) {
      const kind = item.kind === "reminder" ? "reminder" : "follow-up";
      lines.push(`${label}: ${kind} due ${timeIn(item.dueAt, zone)}`);
    }
  }

  return lines;
});
