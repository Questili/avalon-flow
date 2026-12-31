import {
  AvalonAgentId,
  AvalonChatId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEvent, AvalonEventId, AvalonScheduledTaskCard } from "@t3tools/contracts/avalonLead";
import { avalonMailGapText } from "@t3tools/contracts/avalonMailGap";
import type { AvalonTriggerFired } from "@t3tools/contracts/avalonTriggers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  checkOwnMail,
  leftOutLine,
  ownMailSorter,
  type OwnMailTrouble,
  troubleLines,
  troubleUntold,
} from "../../arrivals/ownMailWatch.ts";
import * as Repository from "../../chat/AvalonChatRepository.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { markEventPrivate } from "../../connections/privateCarry.ts";
import * as AvalonBudget from "../../lead/AvalonBudget.ts";
import * as LeadDelivery from "../../lead/LeadDelivery.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import {
  askerOf,
  cardChatFor,
  directChatWith,
  firingOrigin,
  sharedChatOf,
  theirDirectChat,
  wordsReadable,
} from "../../triggers/deferralOrigin.ts";
import { hex } from "../../triggers/deferrals.ts";
import * as AvalonSchedules from "../../triggers/avalonSchedules.ts";
import { encodeWish, wantedAt, wishOf } from "../../triggers/mailWish.ts";
import { runsNextIso } from "../../triggers/ownClock.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { budgetAllows } from "../admit.ts";
import { makeCheckIn } from "./checkIn.ts";
import { projectSchedulePause } from "../../scheduled/cardState.ts";
import { OVERLAPPING_RUN } from "../../scheduled/runs.ts";
import { foldIntoWaitingRun } from "../../lead/cardTapDeliveries.ts";
import { notice } from "../../scheduled/notice.ts";
import { nativeLane, ownerRoutineSetter, privateDirectChat } from "../../scheduled/personal.ts";
import { scheduledId } from "../../scheduled/wait.ts";
import { scheduledTaskWidgetId, taskFallback } from "./task.ts";

const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);
const decodeCard = Schema.decodeUnknownEffect(AvalonScheduledTaskCard);
const skipped = { outcome: "skipped" } as const;
/** A wish that heard nothing, or couldn't look now: nobody is told, and its next check looks. */
const heardNothing = { ...skipped, quiet: true, countsAsFailure: false } as const;
/** A delivery's card names a time. One of a wish is never shown (`syncNative`). */
const NO_TIME = { at: "00:00", days: [0, 1, 2, 3, 4, 5, 6] };
const countedSkip = (
  code: "paused" | "no_agent" | "budget",
  why: string,
  countsAsFailure: boolean,
): {
  readonly outcome: "skipped";
  readonly code: "paused" | "no_agent" | "budget";
  readonly reason: string;
  readonly countsAsFailure: boolean;
} => ({
  outcome: "skipped",
  code,
  reason: why,
  countsAsFailure,
});

/** A schedule as `sharedChatOf` reads it: set for its chat when its row's audience is 'shared'. */
export const sourceOf = (
  row: Pick<AvalonSchedules.AvalonSchedule, "chatId" | "sourceEvent" | "audience">,
) => ({
  chat: row.chatId,
  source_event: AvalonEventId.make(row.sourceEvent),
  ...(row.audience === "shared" ? { for_chat: true as const } : {}),
});

/** The lead a schedule's row names, if it is still a live lead. */
export const scheduleLead = Effect.fn("AvalonScheduledTasks.scheduleLead")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  agentId: string,
) {
  const [row] = yield* sql<{ agentId: string; name: string; ownerChatId: string }>`
      SELECT l.agent_id AS "agentId", l.name, l.owner_chat_id AS "ownerChatId" FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        AND a.role = 'lead' AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}`;
  return row === undefined
    ? undefined
    : {
        agentId: AvalonAgentId.make(row.agentId),
        name: row.name,
        ownerChatId: AvalonChatId.make(row.ownerChatId),
      };
});

export const makeNativeTask = Effect.fn("AvalonHandler.makeNativeTask")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const budget = yield* AvalonBudget.AvalonBudget;
  const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
  const cards = yield* LeadDelivery.makeCardWriter;
  const prepareCheckIn = yield* makeCheckIn();
  const postNotice = Effect.fn("AvalonScheduledTasks.notice")(
    (...args: Parameters<typeof notice>) =>
      notice(...args).pipe(Effect.provideService(Repository.AvalonChatRepository, repo)),
  );
  const connections = yield* Effect.serviceOption(AvalonConnections);
  const sorter = yield* ownMailSorter;
  /**
   * The new mail a wish's person asked to hear about (`triggers/mailWish.ts`). Undefined, with
   * their mailbox left unread, while it is off or no longer theirs alone.
   */
  const hearMail = Effect.fn("AvalonScheduledTasks.hearMail")(
    function* (
      row: AvalonSchedules.AvalonSchedule,
      task: AvalonSchedules.NativeTask,
      manual: boolean,
      now: number,
    ) {
      const wish = wishOf(row);
      if (wish === undefined || Option.isNone(connections) || Option.isNone(sorter))
        return undefined;
      const { orgId, scheduleId } = row;
      const [held] = yield* sql`SELECT 1 FROM avalon_scheduled_control WHERE org_id = ${orgId}
      AND id = ${scheduledId("native", scheduleId)}
      AND (paused_at IS NOT NULL OR deleted_at IS NOT NULL)`;
      if (
        held !== undefined ||
        row.deletedAt !== null ||
        !(yield* AvalonSchedules.runnable(sql, row, task)) ||
        (yield* nativeLane(sql, row)) !== "personal"
      )
        return undefined;
      const zone = yield* AvalonSchedules.anchorZone(orgId, row);
      return yield* checkOwnMail(
        { connections: connections.value, sorter: sorter.value },
        {
          orgId,
          personId: AvalonPersonId.make(row.saidBy),
          wish,
          widgetId: scheduledTaskWidgetId(orgId, scheduleId),
          zone,
          notNow: !manual && !wantedAt(wish, zone, now),
          now,
        },
      );
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const privateCheckIn = (row: AvalonSchedules.AvalonSchedule) =>
    row.checkIn === 1 && row.privateTo !== null
      ? privateDirectChat(sql, row.orgId, row.chatId, row.privateTo, row.agentId)
      : Effect.undefined;
  /**
   * One run of a native schedule. Its row says which lead, chat and audience; the task's prompt
   * is acted on only while it hashes to what the owner set up. An edited one is put to the lead
   * once, in the owner's chat, to ask; later runs skip until the owner confirms it.
   */
  const prepare = Effect.fn("AvalonScheduledTasks.runNative")(function* (
    fire: AvalonTriggerFired,
    now: number,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "scheduled_task") return;
    const schedule = yield* AvalonSchedules.readSchedule(sql, orgId, payload.subject.itemId);
    if (schedule === undefined)
      return Effect.succeed({ ...skipped, countsAsFailure: true as const });
    const manual = fire.fireId.endsWith(":manual");
    const task = yield* AvalonSchedules.readNativeTask(sql, schedule.taskId);
    const lead = yield* scheduleLead(sql, orgId, schedule.agentId);
    const hash = task === undefined ? undefined : yield* AvalonSchedules.promptSha256(task.prompt);
    // A wish's words aren't the task's, so a change to those on T3's screen changes nothing.
    const confirmed = schedule.ownMail !== null || hash === schedule.contentSha256;
    const hadLead = lead !== undefined;
    const admitted = yield* budgetAllows(budget, orgId, lead, "P2");
    const paused = yield* isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    // Only a check-in that will run reads outside sources: one whose setup is gone is skipped below.
    const lane =
      schedule.checkIn === 1 && confirmed && admitted && !paused && lead !== undefined
        ? yield* nativeLane(sql, schedule)
        : undefined;
    const checkIn =
      lead !== undefined && (lane === "personal" || lane === "owner")
        ? yield* prepareCheckIn(
            orgId,
            lead.agentId,
            schedule.scheduleId,
            manual,
            lane === "personal",
          )
        : undefined;
    const heard =
      task !== undefined && confirmed && admitted && !paused && lead !== undefined
        ? yield* hearMail(schedule, task, manual, now)
        : undefined;
    return Effect.gen(function* () {
      const row = yield* AvalonSchedules.readSchedule(sql, orgId, schedule.scheduleId);
      // Deleted, or paused (from the card or T3's screen, a Run now too), or its setter gone
      // since the slot fired: drop the fire.
      if (
        row === undefined ||
        task === undefined ||
        hash === undefined ||
        row.deletedAt !== null ||
        !(yield* AvalonSchedules.runnable(sql, row, task))
      )
        return { ...skipped, countsAsFailure: true as const };
      // Prepared outside facts and budget only apply to this assignment and wording.
      if (
        row.agentId !== schedule.agentId ||
        row.checkIn !== schedule.checkIn ||
        row.contentSha256 !== schedule.contentSha256
      )
        return;
      const lead = yield* scheduleLead(sql, orgId, row.agentId);
      if (lead !== undefined && !hadLead) return;

      // A shared chat's own routine runs there, as its lead; an unconfirmed wording never does.
      const chatOwn =
        lead === undefined || !confirmed
          ? undefined
          : yield* sharedChatOf(sql, orgId, sourceOf(row));
      // Set up for someone alone in their own chat with the lead (a co-owner's too): it runs there.
      const theirs =
        lead === undefined || !confirmed || chatOwn !== undefined
          ? undefined
          : yield* theirDirectChat(sql, orgId, row.chatId, lead.agentId);
      const setup = yield* nativeLane(sql, row);
      if (
        setup !== "personal" &&
        (setup !== "owner" || !(yield* ownerRoutineSetter(sql, orgId, row.saidBy, row.sourceEvent)))
      )
        return { ...skipped, countsAsFailure: true as const };
      const personal = setup === "personal";
      if (personal && (!confirmed || theirs !== row.chatId))
        return {
          ...skipped,
          reason: "The schedule needs its original chat and confirmed wording.",
          countsAsFailure: true as const,
        };
      const lane = chatOwn?.open === true ? chatOwn.chatId : theirs;
      // Words set before someone now reading the room joined: the room's turn gets none of them.
      const withheld =
        chatOwn?.open === true && !(yield* wordsReadable(sql, orgId, row.sourceEvent));
      // An unconfirmed wording is asked about in the owner's chat, as an owner-only turn.
      const origin =
        lead === undefined || !confirmed
          ? undefined
          : yield* firingOrigin(
              sql,
              orgId,
              { chat: row.chatId, source_event: AvalonEventId.make(row.sourceEvent) },
              lead,
            );
      const itemId = row.scheduleId;
      const widget = yield* repo.getWidget({
        orgId,
        widgetId: scheduledTaskWidgetId(orgId, itemId),
      });
      const card = Option.isSome(widget)
        ? Option.getOrUndefined(yield* decodeCard(widget.value.state).pipe(Effect.option))
        : undefined;
      const wish = wishOf(row);
      const every =
        wish === undefined ? (AvalonSchedules.everyOf(task, row.looseAt) ?? card?.every) : NO_TIME;
      if (every === undefined) return { ...skipped, countsAsFailure: true as const };
      const askedBy =
        card?.askedBy ?? (personal ? yield* askerOf(sql, orgId, row.saidBy) : undefined);
      const base = yield* projectSchedulePause(sql, orgId, "native", {
        itemId,
        title: withheld ? "" : task.title,
        every,
        timeZone: AvalonSchedules.hostTimeZone(),
        status: task.enabled === 1 ? "active" : "paused",
        nextRunAt: runsNextIso(AvalonSchedules.ownClockOf(row, task), task.nextRunAt, now),
        around: AvalonSchedules.isAround(task, row.looseAt),
        lastRun: card?.lastRun ?? null,
        ...(askedBy === undefined ? {} : { askedBy }),
      });
      const at = fire.dueAt;
      const settleCard = (lastRun: AvalonScheduledTaskCard["lastRun"]) =>
        Option.isSome(widget) ? cards.update(widget.value, { ...base, lastRun }, now) : Effect.void;
      const title = wish?.title ?? task.title;
      if (wish !== undefined) {
        // Changed, stopped or started anew since the mail was read: the next check goes by that.
        if (
          heard === undefined ||
          lead === undefined ||
          !personal ||
          row.ownMail !== schedule.ownMail ||
          (yield* isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))) ||
          (yield* foldIntoWaitingRun(orgId, scheduledTaskWidgetId(orgId, itemId)).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ))
        )
          return heardNothing;
        yield* sql`UPDATE avalon_schedules
          SET own_mail_json = ${yield* encodeWish({
            ...wish,
            read: heard.read,
            failing: heard.failing,
          })}
          WHERE org_id = ${orgId} AND task_id = ${row.taskId}`;
        for (const [index, gap] of heard.gaps.entries())
          yield* postNotice(
            orgId,
            AvalonChatId.make(row.chatId),
            `${fire.fireId}:gap:${index}`,
            avalonMailGapText(gap, {
              zone: yield* AvalonSchedules.anchorZone(orgId, row).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              ),
              locale: yield* textLocale(orgId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              ),
            }),
            now,
            "chat",
          );
        const untold: Array<OwnMailTrouble> = [];
        for (const trouble of heard.troubles)
          if (
            yield* troubleUntold(orgId, row.saidBy, row.scheduleId, trouble).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )
          )
            untold.push(trouble);
        const lines = [...troubleLines(untold), ...heard.leftOut.map(leftOutLine)];
        for (const [index, line] of lines.entries())
          yield* postNotice(
            orgId,
            AvalonChatId.make(row.chatId),
            `${fire.fireId}:unread:${index}`,
            line,
            now,
            "chat",
          );
        if (heard.mails.length === 0) return heardNothing;
      }
      const skip = Effect.fn("AvalonScheduledTasks.skipNative")(function* (
        why: string,
        code: "paused" | "no_agent" | "budget",
      ) {
        yield* settleCard({ at, status: "skipped", note: why });
        const direct = yield* privateCheckIn(row);
        if (direct === false) return countedSkip(code, why, !personal);
        const own = direct ?? personal;
        const chatId = own
          ? row.chatId
          : row.checkIn === 1
            ? null
            : yield* cardChatFor(sql, orgId, row.chatId, lead?.ownerChatId ?? null);
        if (chatId === null) yield* Effect.logInfo("Avalon check-in skipped", { title, why });
        else
          yield* postNotice(
            orgId,
            chatId,
            fire.fireId,
            `Skipped "${title}": ${why}`,
            now,
            own ? "chat" : "owner",
          );
        return countedSkip(code, why, !personal);
      });
      if (
        paused ||
        (yield* isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
      )
        return yield* skip("Avalon Flow is paused.", "paused");
      if (lead === undefined) return yield* skip("there is no agent to run it.", "no_agent");
      if (!admitted) return yield* skip("today's budget is used up.", "budget");
      if (checkIn !== undefined)
        return yield* checkIn(
          {
            orgId,
            agentId: lead.agentId,
            scheduleId: itemId,
            title,
            what: task.prompt,
            dueAt: Date.parse(fire.dueAt),
            // Made exact on T3's screen since, it fires at the time shown there.
            looseAt: base.around ? row.looseAt : null,
            manualId: manual ? fire.fireId : undefined,
            zone: AvalonSchedules.hostTimeZone(),
            at: now,
            forPerson: personal
              ? { personId: AvalonPersonId.make(row.saidBy), chatId: AvalonChatId.make(row.chatId) }
              : undefined,
          },
          at,
          settleCard,
        );
      if (chatOwn !== undefined && !chatOwn.open) {
        // Paused until someone resumes it, so whoever set it is told once.
        yield* sql`UPDATE avalon_schedules SET pending_enabled = 0, updated_at = ${now}
            WHERE org_id = ${orgId} AND task_id = ${row.taskId}`;
        const why = `it was for ${chatOwn.name}, which ${lead.name} can no longer post in.`;
        yield* settleCard({ at, status: "skipped", note: `Paused: ${why}` });
        const setter = yield* askerOf(sql, orgId, row.saidBy);
        const to =
          setter === undefined || setter.left === true
            ? undefined
            : yield* directChatWith(sql, orgId, setter.personId, lead.agentId);
        yield* postNotice(
          orgId,
          to ?? lead.ownerChatId,
          fire.fireId,
          `Paused "${title}": ${why}`,
          now,
          "chat",
        );
        return { ...skipped, reason: why, countsAsFailure: true as const };
      }
      // One run at a time per routine: a slot while the last is still owed or going folds into it.
      if (
        wish === undefined &&
        (yield* foldIntoWaitingRun(orgId, scheduledTaskWidgetId(orgId, itemId)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      ) {
        const overlapSkipped = (card?.overlapSkipped ?? 0) + 1;
        if (Option.isSome(widget))
          yield* cards.update(
            widget.value,
            {
              ...base,
              lastRun: { at, status: "skipped", note: "the last run was still going" },
              overlapSkipped,
            },
            now,
          );
        return { ...skipped, code: "overlap", reason: OVERLAPPING_RUN } as const;
      }
      if (!confirmed) {
        if (row.askedSha256 === hash) {
          yield* settleCard({
            at,
            status: "skipped",
            note: "waiting for you to confirm its new wording.",
          });
          return {
            outcome: "skipped",
            code: "awaiting_confirmation",
            reason: "Waiting for you to confirm its new wording.",
            countsAsFailure: true,
          } as const;
        }
        yield* sql`UPDATE avalon_schedules SET asked_sha256 = ${hash}, updated_at = ${now}
            WHERE org_id = ${orgId} AND task_id = ${row.taskId}`;
      }
      if (withheld) {
        const setter = yield* askerOf(sql, orgId, row.saidBy);
        const to =
          setter === undefined || setter.left === true
            ? undefined
            : yield* directChatWith(sql, orgId, setter.personId, lead.agentId);
        if (to !== undefined)
          yield* postNotice(
            orgId,
            to,
            `${fire.fireId}:withheld`,
            `"${title}" ran in ${chatOwn?.name ?? "its chat"} without its wording: someone there now couldn't read where you set it. It asked: ${task.prompt}`,
            now,
            "chat",
          );
      }
      const runId = fire.fireId;
      const dedupeKey = `scheduled:${runId}`;
      const eventId = AvalonEventId.make(
        `scheduled_${hex(`${orgId.length}:${orgId}${dedupeKey}`)}`,
      );
      const event = yield* decodeEvent({
        _tag: "deferral.due",
        eventId,
        orgId,
        agentId: lead.agentId,
        receivedAt: fire.firedAt,
        provenance: { _tag: "system" },
        dedupeKey,
        subject: { type: "scheduled_task", itemId, runId, triggerId: payload.triggerId },
        lateByMs: fire.lateByMs,
        ...(heard === undefined ? {} : { mail: heard.mails }),
        ...(lane === undefined
          ? origin === undefined
            ? {}
            : { origin }
          : {
              origin: {
                agentId: lead.agentId,
                chatId: lane,
                personId: AvalonPersonId.make(row.saidBy),
              },
              chatId: lane,
            }),
      });
      if (wish !== undefined)
        yield* markEventPrivate(orgId, eventId, row.saidBy).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
      const running = { ...base, lastRun: { at, status: "running" as const } };
      yield* deliveries.handOff(event, {
        orgId,
        eventId,
        kind: "scheduled_task",
        agentId: lead.agentId,
        chatId: lane ?? lead.ownerChatId,
        widget: {
          widgetId: scheduledTaskWidgetId(orgId, itemId),
          type: "scheduled_task",
          state: running,
        },
        fallbackBody: taskFallback(lead.name, title),
        deadlineAt: now + LeadDelivery.DELIVERY_DEADLINE_MS.scheduled_task,
      });
      yield* settleCard(running.lastRun);
      return { outcome: "queued" } as const;
    });
  });

  const failureRecipient = Effect.fn("AvalonHandler.nativeFailureRecipient")(function* (
    fire: AvalonTriggerFired,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "scheduled_task") return;
    const row = yield* AvalonSchedules.readSchedule(sql, orgId, payload.subject.itemId);
    if (row === undefined || row.deletedAt !== null) return;
    const lead = yield* scheduleLead(sql, orgId, row.agentId);
    if (lead === undefined) return;
    const lane = yield* nativeLane(sql, row);
    if (lane === "missing" || lane === "closed") return;
    const direct = yield* privateCheckIn(row);
    if (direct === false) return;
    const personal = direct ?? lane === "personal";
    if (personal && !(yield* AvalonSchedules.runnable(sql, row, { enabled: 1 }))) return;
    const chatId = personal
      ? row.chatId
      : row.checkIn === 1
        ? lead.ownerChatId
        : yield* cardChatFor(sql, orgId, row.chatId, lead.ownerChatId);
    if (chatId === null) return;
    return { chatId, lead, personal, taskId: row.taskId, itemId: payload.subject.itemId };
  });
  const giveUp = Effect.fn("AvalonHandler.giveUpNative")(function* (
    fire: AvalonTriggerFired,
    now: number,
    permanent: boolean,
  ) {
    const recipient = yield* failureRecipient(fire);
    if (recipient === undefined) return;
    const { chatId, lead, personal, taskId, itemId } = recipient;
    const task = yield* AvalonSchedules.readNativeTask(sql, taskId);
    yield* postNotice(
      fire.orgId,
      chatId,
      fire.fireId,
      taskFallback(lead.name, task?.title ?? itemId),
      now,
      personal ? "chat" : "owner",
    );
    if (personal) {
      const widget = yield* repo.getWidget({
        orgId: fire.orgId,
        widgetId: scheduledTaskWidgetId(fire.orgId, itemId),
      });
      if (Option.isSome(widget) && widget.value.closedAt === null) {
        const card = Option.getOrUndefined(
          yield* decodeCard(widget.value.state).pipe(Effect.option),
        );
        if (card !== undefined)
          yield* cards.update(
            widget.value,
            {
              ...card,
              lastRun: {
                at: fire.dueAt,
                status: "failed",
                note: permanent
                  ? "This item's details could not be read."
                  : "It could not run in time.",
              },
            },
            now,
          );
      }
    }
  });

  return {
    prepare,
    giveUp,
    failureMessage: "Avalon scheduled run failed",
  } as const;
});
