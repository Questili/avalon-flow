import {
  AvalonAgentId,
  type AvalonEvent,
  type AvalonOrgId,
  AvalonPersonId,
  MemoryItemEvery,
  ScheduledTaskSchedule,
  type AvalonPulseActor,
  type AvalonPulseFact,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { sentMail, type SentMail } from "../connections/Sending.ts";
import { DAY_MS } from "../durations.ts";
import { cappedText, encoded } from "../lead/quote.ts";
import { markLabelledRecordsShown, standingTitle } from "../lead/OutsideContent.ts";
import { tracked } from "../lead/tracked.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { dayIn, timeIn } from "../work/money.ts";
import { ownerZone, recordName } from "../work/recordRows.ts";
import { declineLine, givenDeclines } from "./declines.ts";
import { leadNamer } from "../work/toolNames.ts";
import { clientHistory } from "./clientHistory.ts";
import { headStarts } from "./headStart.ts";
import { covers, endedHolds } from "./holds.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { inOwnerTime } from "./checkInSeeds.ts";
import { teamHoursNow } from "./nudge.ts";
import { readNowState, RoutineHasNowState } from "./nowState.ts";
import { lateReminders } from "./told.ts";
import { LOOKED_AFTER_SENSES } from "./senses/deals.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";

export const PULSE_RULE =
  "What needs attention, as Avalon Flow computed it from its own records just now. Nobody asked for these facts, so each one you raise arrives one tap from done: do what you may do alone and say it in a line; draft what leaves the company (a mail_send to its writeTo by avalon_connection_call, its document attached, from an account in mailFrom) so its card waits on the owner; or put one card with the real answers (money_propose for money, else avalon_ask). When the head start can't be made, ask whoever has what is missing yourself with avalon_ask to them, such as the teammate who looks after the client; only when no one does, say once what is missing. Never ask whether to start. Leave a fact that needs nothing or is already in hand. teamHours says, per person, whether they are inside their own working hours now: go by it, never by the team's or your own reckoning.";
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
  "mailDigest is the past hour's new mail in this person's own mailbox, one line a mail, as a small model read it; outside lists the same mails. It is theirs alone, and nobody asked: send them one short message with avalon_send naming only the mails that need them or that they would want to hear now, and end with avalon_skip when none does. Never pass any of it to anyone else. Open a mail by its thread before you answer it, draft from it or act on it.";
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
/** The morning check-in, which took over the morning brief's sections. */
export const MORNING_RULE =
  "This is the morning check-in. Besides the pulse: what is due today, overdue promises, what waits on the owner, reviews and red checks, objectives this week and stuck tasks. Its page's sections: Needs you, Money, Clients, Work, Coming up. Use only the ones you have something for, Needs you first, a few short lines in each, and tell every pulse fact in the section it belongs to, as the pulse rule says. It is sent on a quiet morning too: when nothing here needs them, say so under Needs you, then Coming up only if something is.";
/** The evening check-in, which took over the evening summary's sections. */
export const EVENING_RULE =
  "This is the evening summary: the day as these facts have it, what got done, what moved or slipped, and what is still open and carries to tomorrow. A line marked done says a person or agent marked a task done: say it that way, naming who when the line does, and never retell the task's title as something that happened. Its page's sections: Done, Moved, Slipped, Still open, Tomorrow; only the ones you have something for, a few short lines in each. `today` is Avalon Flow's own record of what happened in the company today, whatever an earlier message already told the owner: sum it up, and never call a day quiet or say nothing was done while it has lines. Anything else they were told today, tell again only where it changed." +
  " " +
  CHECK_IN_NOW_RULE;
const SECTION_CAP = 30;
const MAILED_SENSES = new Set<AvalonPulseFact["sense"]>(["invoice_overdue", "quote_unanswered"]);
const CHECK_IN_CAP = 200;

/**
 * The owner's open pulse facts for a prompt, grouped by project, the ones that woke this turn first.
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
  /** The own mailboxes this turn may use, its person's alone (`turnMailboxes`). */
  readonly ownAccounts?: ReadonlyArray<{ readonly connection: string; readonly account: string }>;
}) {
  const tell = input.checkIn;
  const checkIn = tell !== undefined;
  const shell = yield* AvalonShell.getForDisplay(input.orgId);
  const read = yield* AvalonPulse.read({
    shell,
    orgId: input.orgId,
    at: input.now,
    viewer: { _tag: "owner" },
    personId: input.personId,
    limit: 200,
  });
  const all =
    tell === undefined ? read : { ...read, facts: read.facts.filter((fact) => tell.has(fact.key)) };
  const wokeFor = input.wokeFor.filter(
    (key) => !AvalonPulse.quiet({ sense: key.split(":")[0] ?? "" }, shell),
  );
  const woke = new Set(wokeFor);
  const open = new Set(all.facts.map((fact) => fact.key));
  const gone = wokeFor.filter((key) => !open.has(key));
  const setAside =
    tell === undefined ? [] : (yield* givenDeclines(input.orgId, input.now, tell)).map(declineLine);
  const sql = yield* SqlClient.SqlClient;
  const [checkInOwner] =
    checkIn && !(yield* RoutineHasNowState)
      ? yield* sql<{ id: string }>`SELECT a.owner_person_id AS id FROM avalon_agents a
        WHERE a.org_id = ${input.orgId} AND a.agent_id = ${input.agentId} AND a.retired_at IS NULL
          AND ${sql.literal(ownerLevelSql("a.org_id", "a.owner_person_id"))}`
      : [];
  const quiet =
    (checkIn ? all.facts.length : all.total) === 0 && gone.length === 0 && setAside.length === 0;
  if (quiet && checkInOwner === undefined) return undefined;
  // A turn woken for some facts reads those, not every open one (`pulse_read` has the rest).
  const shown = (
    !checkIn && woke.size > 0 ? all.facts.filter((fact) => woke.has(fact.key)) : all.facts
  )
    .toSorted((a, b) => Number(woke.has(b.key)) - Number(woke.has(a.key)))
    .slice(0, checkIn ? CHECK_IN_CAP : SECTION_CAP);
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
  // An overdue invoice or unanswered quote comes with the mail it went in, to reply in that thread.
  const mailed = new Map<string, SentMail>();
  for (const fact of shown)
    if (MAILED_SENSES.has(fact.sense) && fact.subject.recordId !== undefined) {
      const [sent] = yield* sentMail({
        orgId: input.orgId,
        recordIds: [fact.subject.recordId],
        limit: 1,
      });
      if (sent !== undefined) mailed.set(fact.key, sent);
    }
  const name = yield* leadNamer(input.orgId, input.agentId);
  // "owner" is the role, not a person: whoever holds owner-level access acts.
  const who = (actor: AvalonPulseActor | NonNullable<AvalonPulseFact["handled"]>["by"]) =>
    actor._tag === "owner" ? "the owner" : name(actor);
  // A client gone quiet or cold comes with what we did for them, so a suggestion has substance.
  const histories = new Map<string, Effect.Success<ReturnType<typeof clientHistory>>>();
  for (const fact of shown)
    if (
      (fact.sense === "client_cold" || fact.sense === "client_quiet") &&
      fact.subject.recordId !== undefined &&
      !histories.has(fact.subject.recordId)
    )
      histories.set(
        fact.subject.recordId,
        yield* clientHistory(input.orgId, fact.subject.recordId, input.now),
      );
  const starts = yield* headStarts(input.orgId, shown, input.ownAccounts ?? []);
  const ended = checkIn
    ? yield* asideEnded(input.orgId, input.agentId, input.now, shown, input.checkInEvents ?? [])
    : new Map<string, string>();
  const reminders = yield* lateReminders(
    input.orgId,
    input.pulseEvents ?? input.checkInEvents ?? [],
    shown,
    zone,
  );
  const afterOutside = yield* markLabelledRecordsShown(
    { orgId: input.orgId, agentId: input.agentId },
    {
      recordIds: shown.flatMap((fact) =>
        fact.subject.recordId === undefined ? [] : [fact.subject.recordId],
      ),
      keys: shown.flatMap((fact) => [
        ...(fact.scope.projectKey === undefined ? [] : [fact.scope.projectKey]),
        ...(fact.measure?.from._tag === "playbook" ? [fact.measure.from.key] : []),
      ]),
    },
  );
  const titleOf = (title: string, ...ids: ReadonlyArray<string | undefined>) =>
    standingTitle(
      title,
      ids.some((id) => id !== undefined && afterOutside.has(id)),
    );
  const row = (fact: AvalonPulseFact) => ({
    key: fact.key,
    about:
      fact.subject.key === fact.subject.title
        ? titleOf(fact.subject.title, fact.subject.recordId, fact.subject.key)
        : `${recordName(fact.subject.key, fact.subject.number)} ${titleOf(fact.subject.title, fact.subject.recordId, fact.subject.key)}`,
    ...(fact.scope.billTo === undefined ? {} : { billTo: fact.scope.billTo }),
    consequence: [fact.consequence, reminders.get(fact.key)].filter(Boolean).join(" "),
    // A renewal's heads-up only mentions it; who drafts it acts from the draft day.
    ...(fact.stage === "heads_up" ? {} : { acts: who(fact.actor) }),
    ...(LOOKED_AFTER_SENSES.has(fact.sense) ? { heading: "Clients" } : {}),
    ...(fact.measure?.from._tag === "playbook"
      ? {
          playbook: `${titleOf(fact.measure.from.title, fact.measure.from.key)} (${fact.measure.from.key})`,
        }
      : {}),
    ...(fact.measure === undefined
      ? {}
      : { rule: `${fact.measure.threshold} ${fact.measure.unit} (now ${fact.measure.value})` }),
    ...(mailed.has(fact.key)
      ? {
          sentIn: (({ at, connection, account, from, to, subject, threadId }) => ({
            at: timeIn(Date.parse(at), zone),
            connection,
            account,
            from,
            to,
            subject,
            threadId,
          }))(mailed.get(fact.key)!),
        }
      : MAILED_SENSES.has(fact.sense)
        ? { sentIn: "no mail with it on record" }
        : {}),
    ...starts.byFact.get(fact.key),
    ...(ended.has(fact.key) ? { setAsideEnded: ended.get(fact.key) } : {}),
    ...(fact.sensitive ? { sensitive: true } : {}),
    ...(woke.has(fact.key) ? { wokeYou: true } : {}),
    ...(fact.subject.recordId !== undefined && histories.has(fact.subject.recordId)
      ? { history: histories.get(fact.subject.recordId) }
      : {}),
  });
  const groups = new Map<string, Array<ReturnType<typeof row>>>();
  for (const fact of shown) {
    const project =
      fact.scope.projectKey === undefined
        ? "No project"
        : `${titleOf(fact.scope.projectTitle ?? "", fact.scope.projectKey)} (${fact.scope.projectKey})`.trim();
    groups.set(project, [...(groups.get(project) ?? []), row(fact)]);
  }
  const team = yield* teamHoursNow(input.orgId, input.now);
  return {
    ...(now === undefined ? {} : { now }),
    asOf: timeIn(DateTime.toEpochMillis(all.asOf), zone),
    total: checkIn ? all.facts.length : all.total,
    ...(team.length === 0 ? {} : { teamHours: team }),
    ...(starts.mail === undefined ? {} : { mailFrom: starts.mail }),
    ...(!checkIn && all.total > shown.length
      ? { shown: shown.length, more: "pulse_read has the rest" }
      : {}),
    ...(setAside.length === 0 ? {} : { setAside }),
    byProject: [...groups].map(([project, facts]) => ({ project, facts })),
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
        const every = inOwnerTime(
          { at: row.looseAt ?? schedule.timeOfDay, days: hostDays },
          row.ownerTime,
          zone,
          now,
          host,
        );
        lines.push(`${label}: ${everyTime(every, row.looseAt !== null)}${paused}`);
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

  const posts = yield* sql<{ postId: string; at: number }>`SELECT post_id AS "postId", at_ms AS at
    FROM avalon_social_posts WHERE org_id = ${orgId} AND agent_id = ${agentId}
      AND kind = 'post' AND state IN ('scheduling', 'scheduled') AND at_ms >= ${now}
    ORDER BY at_ms, post_id`;
  for (const post of posts)
    lines.push(`${cappedText(post.postId)}: social post at ${timeIn(post.at, zone)}`);
  return lines;
});
