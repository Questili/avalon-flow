import { AvalonChatId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonScheduledTaskCard } from "@t3tools/contracts/avalonLead";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { iso } from "../dayText.ts";
import { MINUTE_MS } from "../durations.ts";
import { notice } from "../scheduled/notice.ts";
import { nativeLane, LOST_SETUP } from "../scheduled/personal.ts";
import { scheduledTaskWidgetId } from "../handler/kinds/task.ts";
import { makeCardWriter } from "../lead/LeadDelivery.ts";
import * as AvalonTriggerInbox from "./AvalonTriggerInbox.ts";
import { type AvalonSchedule, readNativeTask, readSchedule } from "./avalonSchedules.ts";
import { matchesNativeInbox, matchesNativeTask, nativeFire, nativeTapRange } from "./nativeFire.ts";

import { AVALON_SCHEDULE_TASK_PREFIX } from "./taskIds.ts";

const HANDOFF_LIMIT_MS = 3 * MINUTE_MS;
const refused = "Avalon Flow couldn't start it now. Ask your agent in the chat.";
const decodeCard = Schema.decodeUnknownOption(AvalonScheduledTaskCard);

export const nativeTapPending = Effect.fn("AvalonSchedules.nativeTapPending")(function* (
  sql: SqlClient.SqlClient,
  row: AvalonSchedule,
) {
  if (row.runNowAt !== null) return true;
  const [pending] = yield* sql`SELECT 1 FROM avalon_trigger_inbox
    WHERE ${nativeTapRange(sql, row)} AND consumed_at IS NULL
    ORDER BY fire_id LIMIT 1`.pipe(NodeSqliteClient.readOnly);
  return pending !== undefined;
});

export const makeNativeTap = Effect.fn("AvalonSchedules.makeNativeTap")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  const repo = yield* Repository.AvalonChatRepository;
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const threads = yield* ThreadManagement.ThreadManagementService;
  const cards = yield* makeCardWriter;

  const refuse = Effect.fn("AvalonSchedules.refuseNativeTap")(function* (
    row: AvalonSchedule,
    lane: Effect.Success<ReturnType<typeof nativeLane>>,
    pressedAt: number,
    receipt: string,
    now: number,
  ) {
    const { orgId, scheduleId } = row;
    const why = lane === "missing" ? LOST_SETUP : refused;
    const widget = yield* repo.getWidget({
      orgId,
      widgetId: scheduledTaskWidgetId(orgId, scheduleId),
    });
    if (Option.isSome(widget) && widget.value.closedAt === null) {
      const card = decodeCard(widget.value.state);
      if (
        Option.isSome(card) &&
        card.value.lastRun?.status === "running" &&
        card.value.lastRun.at === iso(pressedAt)
      )
        yield* cards.update(
          widget.value,
          {
            ...card.value,
            lastRun: { at: iso(pressedAt), status: "skipped", note: why },
          },
          now,
        );
    }
    if (lane === "missing" || lane === "closed") return;
    const [chat] =
      lane === "owner"
        ? yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId"
      FROM avalon_leads l JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${row.agentId}
        AND c.kind = 'direct' AND c.archived_at IS NULL
      ORDER BY c.chat_id LIMIT 1`
        : [];
    const destination = lane === "owner" ? chat?.chatId : row.chatId;
    if (destination !== undefined) {
      const message = yield* notice(
        orgId,
        AvalonChatId.make(destination),
        receipt,
        refused,
        now,
        lane === "owner" ? "owner" : "chat",
      ).pipe(Effect.provideService(Repository.AvalonChatRepository, repo));
      if (Option.isSome(hub))
        yield* sql.afterCommit(hub.value.publish({ type: "message.posted", orgId, message }));
    }
  });

  const stage = Effect.fn("AvalonSchedules.stageNativeTap")(function* (
    orgId: AvalonOrgId,
    scheduleId: string,
  ) {
    const row = yield* readSchedule(sql, orgId, scheduleId);
    if (row === undefined || row.runNowAt === null) return;
    const pressedAt = row.runNowAt;
    if (row.deletedAt === null) {
      const now = yield* Clock.currentTimeMillis;
      const lane = yield* nativeLane(sql, row);
      const run = `tap:${SecureRandom.uuidV4Unsafe()}:manual`;
      const expired = now - pressedAt >= HANDOFF_LIMIT_MS;
      const task = expired ? undefined : yield* readNativeTask(sql, row.taskId);
      const thread =
        task === undefined ||
        !row.taskId.startsWith(AVALON_SCHEDULE_TASK_PREFIX) ||
        !matchesNativeTask(row, task)
          ? null
          : yield* threads.getThreadShell(row.inboxThreadId);
      if (
        task === undefined ||
        thread === null ||
        !matchesNativeInbox(task, thread) ||
        lane === "missing" ||
        lane === "closed"
      )
        yield* refuse(row, lane, pressedAt, `ns:${row.taskId}:${run}`, now);
      else {
        const fire = yield* nativeFire(row, run, now, now);
        if (!(yield* inbox.put(fire, now)))
          return yield* new AvalonTriggerInbox.AvalonTriggerInboxConflict({
            orgId,
            reason: "identity_conflict",
          });
      }
    }
    const cleared = yield* sql`UPDATE avalon_schedules SET run_now_at = NULL
        WHERE org_id = ${orgId} AND schedule_id = ${scheduleId} AND run_now_at = ${pressedAt}
        RETURNING schedule_id`;
    if (cleared.length !== 1)
      return yield* new AvalonTriggerInbox.AvalonTriggerInboxConflict({
        orgId,
        reason: "identity_conflict",
      });
  }, sql.withTransaction);

  return Effect.fn("AvalonSchedules.stageNativeTaps")(function* (orgId: AvalonOrgId) {
    const taps = yield* sql<{ scheduleId: string }>`SELECT schedule_id AS "scheduleId"
      FROM avalon_schedules WHERE org_id = ${orgId} AND run_now_at IS NOT NULL
      ORDER BY run_now_at, schedule_id`.pipe(NodeSqliteClient.readOnly);
    for (const { scheduleId } of taps)
      yield* stage(orgId, scheduleId).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Avalon schedule tap failed: run now", { orgId, scheduleId, cause }),
        ),
      );
  });
});
