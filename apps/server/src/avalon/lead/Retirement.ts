import { pauseMailRulesFor } from "../arrivals/ruleLifecycle.ts";
import {
  type AvalonAgentId,
  type AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { settleEndedEvents } from "./AvalonEventQueue.ts";
import { closeRetiredTroubles } from "../host/AvalonHostCare.ts";
import {
  closeHeldQuestions,
  reopenRetiredQuestions,
  retiredQuestionText,
} from "../questions/openQuestions.ts";
import { wishAfresh } from "../triggers/mailWish.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";

/**
 * What retiring an agent does to everything it has in flight, inside the transaction that sets
 * `retired_at`, and what restoring it undoes. Its chats, history, memory and Work entries stay.
 */

export const RETIRED_NOTICE_PREFIX = STORED_ID.retired;
export const retiredNoticeId = (messageId: AvalonMessageId) =>
  AvalonMessageId.make(`${RETIRED_NOTICE_PREFIX}${messageId}`);
/** Avalon's line, never the model's, when someone writes to a retired agent in their chat with it. */
export const retiredAgentNotice = (name: string) =>
  `${name} has been retired, so it won't see this or reply.`;

/** The owner chat of a retired agent that no live one shares: its pings wait for a restore. */
export const retiredOwnerChat = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) =>
  sql`SELECT 1 FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.owner_chat_id = ${chatId} AND a.retired_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_leads o JOIN avalon_agents b ON b.org_id = o.org_id
        AND b.agent_id = o.agent_id AND b.retired_at IS NULL
        WHERE o.org_id = l.org_id AND o.owner_chat_id = l.owner_chat_id)
    LIMIT 1`;

/** Chats the agent is in where no live agent remains to answer a timer: their timers wait. */
const heldChats = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, agentId: AvalonAgentId) =>
  sql`SELECT m.chat_id FROM avalon_chat_members m
    WHERE m.org_id = ${orgId} AND m.principal_kind = 'agent' AND m.agent_id = ${agentId}
      AND m.left_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_chat_members o JOIN avalon_agents a ON a.org_id = o.org_id
        AND a.agent_id = o.agent_id AND a.role = 'lead' AND a.retired_at IS NULL
        WHERE o.org_id = m.org_id AND o.chat_id = m.chat_id AND o.principal_kind = 'agent'
          AND o.left_at IS NULL)`;

/**
 * In the retirement's transaction, after `retired_at` is set. Returns the running wake-ups the
 * caller stops after commit (`AvalonStop.abortTurns`) and whether any queued event expired.
 */
export const retire = Effect.fn("AvalonRetirement.retire")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly retiredAt: string;
    readonly now: number;
  },
  chat: Pick<AvalonChatService["Service"], "dismissArrival" | "closeReplaced" | "notice">,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, now } = input;
  // Every turn it ever began, whatever its state (a join may have aborted one already): the mark
  // outlives a restore, so what such a turn sent meanwhile still starts stopped.
  yield* sql`UPDATE avalon_wakeups SET retired_at = ${now}
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND retired_at IS NULL`;
  // Its turns under way, as a join aborts one: nothing more lands anywhere, memory is discarded.
  const turns = yield* sql<{ wakeupId: string }>`
    UPDATE avalon_wakeups SET aborted_at = ${now},
      shared_since = COALESCE(shared_since, ${now})
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND status = 'running'
      AND aborted_at IS NULL AND settled_at IS NULL
    RETURNING wakeup_id AS "wakeupId"`;
  // Waiting, or held by a turn just aborted (whose finish would requeue it): never runs.
  const expired = yield* sql`UPDATE avalon_events AS e SET state = 'expired'
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND (e.state IN ('queued', 'failed')
      OR (e.state = 'claimed' AND EXISTS (SELECT 1 FROM avalon_wakeups w WHERE w.org_id = e.org_id
        AND w.wakeup_id = e.wakeup_id AND w.aborted_at IS NOT NULL)))
    RETURNING event_id`;
  // Someone whose message in their direct chat now goes unanswered hears why, once per chat.
  const ids = expired.map((row) => String(row.event_id));
  const unanswered =
    ids.length === 0
      ? []
      : yield* sql<{ chatId: AvalonChatId; messageId: AvalonMessageId; name: string }>`
          SELECT m.chat_id AS "chatId", MAX(m.message_id) AS "messageId",
            COALESCE(l.name, a.display_name) AS name
          FROM avalon_events e
          JOIN avalon_messages m ON m.org_id = e.org_id AND m.author_kind = 'human'
            AND m.message_id = json_extract(e.json, '$.messageId')
          JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.kind = 'direct'
          JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
          LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
          WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.tag = 'chat.message'
            AND e.event_id IN ${sql.in(ids)}
          GROUP BY m.chat_id ORDER BY m.chat_id`;
  for (const row of unanswered)
    yield* chat.notice({
      orgId,
      chatId: row.chatId,
      messageId: retiredNoticeId(row.messageId),
      audience: "chat",
      body: retiredAgentNotice(row.name),
    });
  // Avalon-clock timers in chats no live agent answers: deferrals, reminders and scheduled runs.
  const chats = heldChats(sql, orgId, agentId);
  yield* sql`INSERT INTO avalon_retirement_holds
      (org_id, agent_id, kind, target_id, next_run_at, held_at)
    SELECT t.org_id, ${agentId}, 'trigger', t.trigger_id, t.next_run_at, ${now} FROM avalon_triggers t
    WHERE t.org_id = ${orgId} AND t.enabled = 1 AND (
      EXISTS (SELECT 1 FROM avalon_deferral_runs r JOIN avalon_widgets w ON w.org_id = r.org_id
          AND w.widget_id = 'deferral:' || r.org_id || ':' || r.item_id
        WHERE r.org_id = t.org_id AND t.trigger_id IN ('deferral:' || r.item_id || ':heads_up',
            'deferral:' || r.item_id || ':due')
          AND w.chat_id IN (${chats}))
      OR EXISTS (SELECT 1 FROM avalon_scheduled_tasks s JOIN avalon_widgets w ON w.org_id = s.org_id
          AND w.widget_id = 'scheduled:' || s.org_id || ':' || s.item_id
        WHERE s.org_id = t.org_id AND t.trigger_id = 'schedule:' || s.item_id
          AND w.chat_id IN (${chats})))
    ON CONFLICT DO NOTHING`;
  yield* sql`UPDATE avalon_triggers SET enabled = 0, updated_at = ${now}
    WHERE org_id = ${orgId} AND enabled = 1 AND trigger_id IN (SELECT target_id
      FROM avalon_retirement_holds WHERE org_id = ${orgId} AND agent_id = ${agentId}
        AND kind = 'trigger')`;
  // Its native schedules, paused as the card's Pause does; one already paused stays the owner's.
  yield* sql`INSERT INTO avalon_retirement_holds (org_id, agent_id, kind, target_id, held_at)
    SELECT s.org_id, s.agent_id, 'schedule', s.task_id, ${now}
    FROM (${scheduleState(sql)}) s
    WHERE s.org_id = ${orgId} AND s.agent_id = ${agentId} AND s.configured_on
    ON CONFLICT DO NOTHING`;
  yield* sql`UPDATE avalon_schedules SET pending_enabled = 0, updated_at = ${now}
    WHERE org_id = ${orgId} AND task_id IN (SELECT target_id FROM avalon_retirement_holds
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND kind = 'schedule')`;
  // Outstanding sealed approval choices issued by this agent (or targeting its model) close for good.
  const approvals = yield* sql<{
    widgetId: AvalonWidgetId;
  }>`SELECT DISTINCT w.widget_id AS "widgetId"
    FROM avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
    WHERE w.org_id = ${orgId} AND w.closed_at IS NULL AND w.type = 'choice' AND p.ran_message_id IS NULL
      AND json_extract(p.plan_json, '$.kind') NOT IN (
        'undo_answer', 'keep_answer', 'leaver', 'handover', 'bill_duplicate', 'bill_sender', 'service_reach', 'filing')
      AND ((m.author_kind = 'agent' AND m.author_agent_id = ${agentId})
        OR (json_extract(p.plan_json, '$.kind') = 'agent_create'
          AND json_extract(p.plan_json, '$.model') IS NOT NULL AND json_extract(p.plan_json, '$.agentId') = ${agentId}))
    ORDER BY w.widget_id`;
  for (const { widgetId } of approvals)
    yield* chat.closeReplaced({
      orgId,
      widgetId,
      outcome: { title: "No longer needed", text: "The agent was retired." },
    });
  // Its questions close at the retirement's instant, which is how a restore finds them.
  yield* closeHeldQuestions(
    {
      orgId,
      holder: { agentId },
      reason: (row) => retiredQuestionText(row.agentName),
      closedAt: now,
    },
    chat,
  );
  yield* pauseMailRulesFor(orgId, { kind: "agent", id: agentId }, now);
  yield* settleEndedEvents(
    {
      repo: yield* Effect.serviceOption(AvalonChatRepository),
      hub: yield* Effect.serviceOption(AvalonChatHub),
    },
    orgId,
    ids,
    "destination_unavailable",
  );
  yield* sql`UPDATE avalon_github_repo_prefs SET agent_id = NULL, updated_at = ${now}
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  yield* closeRetiredTroubles(orgId, agentId, now);
  return {
    turns: turns.map((row) => AvalonWakeupId.make(row.wakeupId)),
    expired: expired.length,
  };
});

/**
 * In the restore's transaction: the timers and schedules retiring paused run again (a due one
 * fires late, once; a scheduled run more than two hours late is skipped instead), and the
 * questions retiring closed reopen. Expired events and closed requests stay as they are.
 */
export const restore = Effect.fn("AvalonRetirement.restore")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  /** The `retired_at` being undone. */
  readonly retiredAt: string;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, now } = input;
  const retiredAt = Date.parse(input.retiredAt);
  yield* reopenRetiredQuestions({ orgId, agentId, retiredAt, now });
  const held = sql`SELECT target_id FROM avalon_retirement_holds
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  yield* sql`UPDATE avalon_triggers AS t SET enabled = 1, updated_at = ${now},
      next_run_at = COALESCE(t.next_run_at, (SELECT h.next_run_at FROM avalon_retirement_holds h
        WHERE h.org_id = t.org_id AND h.agent_id = ${agentId} AND h.kind = 'trigger'
          AND h.target_id = t.trigger_id))
    WHERE t.org_id = ${orgId} AND t.enabled = 0 AND t.trigger_id IN (${held} AND kind = 'trigger')`;
  yield* sql`UPDATE avalon_schedules SET pending_enabled = 1, updated_at = ${now},
      ${wishAfresh(sql, now)}
    WHERE org_id = ${orgId} AND deleted_at IS NULL AND COALESCE(pending_enabled, 0) = 0
      AND task_id IN (${held} AND kind = 'schedule')`;
  yield* sql`DELETE FROM avalon_retirement_holds WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
});
