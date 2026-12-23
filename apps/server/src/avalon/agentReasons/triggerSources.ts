import type { WhyWindow } from "./AvalonWhy.ts";

export function triggerSources({
  sql,
  orgId,
  chatId,
  messageId,
  wakeupId,
  match,
  source,
}: WhyWindow) {
  const trigger = sql`json_extract(CASE WHEN json_valid(i.payload_json) THEN i.payload_json END, '$.payload.subject.type')`;
  const item = sql`json_extract(CASE WHEN json_valid(i.payload_json) THEN i.payload_json END, '$.payload.subject.itemId')`;
  const outcome = sql`json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.outcome')`;
  const recordedChat = sql`COALESCE(c.chat_id, n.chat_id, s.chat_id)`;
  const fires = source(
    "trigger",
    {
      id: sql`i.fire_id`,
      at: sql`i.received_at`,
      attempts: sql`i.attempts`,
      until: sql`CASE WHEN i.retry_at <= 8640000000000000 THEN i.retry_at END`,
      endedAt: sql`i.consumed_at`,
      chatId: recordedChat,
      agentId: sql`n.agent_id`,
      subject: sql`CASE WHEN n.check_in = 1 THEN 'check_in' ELSE ${trigger} END`,
      code: sql`COALESCE(json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.code'), CASE
      WHEN i.retry_at IS NOT NULL AND i.consumed_at IS NULL THEN 'retrying'
      WHEN ${outcome} IN ('posted', 'queued') THEN 'retried'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'invalid data' THEN 'invalid_data'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'time passed' THEN 'gave_up'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'the reminder is no longer due.' THEN 'not_due'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'its record is set aside' THEN 'record_set_aside'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'there is no chat to remind in.' THEN 'no_chat'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') IN (
        'the task is no longer armed.', 'the task now has a native schedule.'
      ) THEN 'no_longer_armed'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'Avalon Flow is paused.' THEN 'paused'
      WHEN json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.reason') = 'today''s budget is used up.' THEN 'budget'
      WHEN ${outcome} = 'failed' THEN 'failed'
      ELSE 'trigger_skipped' END)`,
    },
    sql`avalon_trigger_inbox i
    LEFT JOIN avalon_chats c ON c.org_id = i.org_id AND c.chat_id = json_extract(CASE WHEN json_valid(i.outcome_json) THEN i.outcome_json END, '$.chatId')
    LEFT JOIN avalon_schedules n ON n.org_id = i.org_id AND n.schedule_id = ${item}
      AND ${trigger} = 'scheduled_task'
    LEFT JOIN avalon_scheduled_tasks s ON s.org_id = i.org_id AND s.item_id = ${item}
      AND ${trigger} = 'scheduled_task'`,
    sql`AND i.org_id = ${orgId} AND (i.attempts > 0 OR i.outcome_json IS NOT NULL)
    AND (${outcome} IN ('skipped', 'failed') OR i.attempts > 0)
    AND ${trigger} IN ('reminder', 'deferral', 'routine', 'scheduled_task')
    ${match(recordedChat, chatId)}`,
  );
  const offline = source(
    "offline",
    {
      id: sql`o.kind || ':' || o.ref`,
      at: sql`o.at`,
      chatId: sql`COALESCE(m.chat_id, n.chat_id, l.chat_id)`,
      agentId: sql`n.agent_id`,
      messageId: sql`m.message_id`,
      personId: sql`m.author_person_id`,
      subject: sql`o.kind`,
      code: sql`CASE o.reason WHEN 'older_than_a_day' THEN 'offline_old'
      WHEN 'over_the_count' THEN 'offline_limit'
      WHEN 'time_passed' THEN 'offline_time' WHEN 'folded' THEN 'offline_time'
      WHEN 'outside_hours' THEN 'offline_hours' ELSE 'unknown' END`,
    },
    sql`avalon_offline_skips o LEFT JOIN avalon_messages m ON m.org_id = o.org_id
    AND m.message_id = o.ref AND o.kind = 'message' AND m.author_kind = 'human'
    LEFT JOIN avalon_schedules n ON n.org_id = o.org_id AND o.kind IN ('scheduled', 'check_in')
      AND o.ref LIKE 'ns:%' AND n.task_id = substr(o.ref, 4, length(o.ref) - length(CAST(o.at AS TEXT)) - 4)
    LEFT JOIN avalon_triggers t ON t.org_id = o.org_id AND o.kind = 'scheduled'
      AND t.trigger_id = substr(o.ref, 1, length(o.ref) - length(CAST(o.at AS TEXT)) - 1)
    LEFT JOIN avalon_scheduled_tasks l ON l.org_id = t.org_id
      AND l.item_id = json_extract(CASE WHEN json_valid(t.subject_json) THEN t.subject_json END, '$.itemId')`,
    sql`AND o.org_id = ${orgId} ${match(sql`COALESCE(m.chat_id, n.chat_id, l.chat_id)`, chatId)} ${match(sql`m.message_id`, messageId)}`,
  );
  const delivery = source(
    "delivery",
    {
      id: sql`d.event_id`,
      at: sql`d.updated_at`,
      chatId: sql`d.chat_id`,
      agentId: sql`d.agent_id`,
      eventId: sql`d.event_id`,
      wakeupId: sql`COALESCE(e.why_wakeup_id, e.wakeup_id)`,
      subject: sql`d.kind`,
      code: sql`'delivery_fallback'`,
    },
    sql`avalon_lead_deliveries d LEFT JOIN avalon_events e ON e.org_id = d.org_id AND e.event_id = d.event_id`,
    sql`AND d.org_id = ${orgId} AND d.status = 'fallback'
    ${match(sql`d.chat_id`, chatId)} ${match(sql`COALESCE(e.why_wakeup_id, e.wakeup_id)`, wakeupId)}`,
  );
  const mail = source(
    "mail_rule",
    {
      id: sql`r.event_id || ':' || r.arrival_id`,
      at: sql`r.settled_at`,
      chatId: sql`m.chat_id`,
      agentId: sql`m.agent_id`,
      eventId: sql`r.event_id`,
      wakeupId: sql`r.wakeup_id`,
      subject: sql`'mail_rule'`,
      code: sql`CASE r.outcome WHEN 'held' THEN 'mail_rule_held' ELSE 'mail_rule_nothing' END`,
    },
    sql`avalon_mail_rule_runs r JOIN avalon_mail_rules m ON m.org_id = r.org_id AND m.rule_id = r.rule_id
    JOIN avalon_arrivals a ON a.org_id = r.org_id AND a.arrival_id = r.arrival_id
    JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id`,
    sql`AND r.org_id = ${orgId} AND r.outcome IN ('held', 'nothing') AND c.person_id IS NULL
    ${match(sql`m.chat_id`, chatId)} ${match(sql`r.wakeup_id`, wakeupId)}`,
  );
  const unstartedMail = source(
    "mail_rule",
    {
      id: sql`a.arrival_id`,
      at: sql`a.rule_held_at`,
      chatId: sql`m.chat_id`,
      agentId: sql`m.agent_id`,
      subject: sql`'mail_rule'`,
      code: sql`CASE a.rule_state WHEN 'held_cap' THEN 'mail_rule_limit'
      WHEN 'held_unverified' THEN 'mail_sender_unverified' ELSE 'mail_rule_held' END`,
    },
    sql`avalon_arrivals a JOIN avalon_mail_rules m ON m.org_id = a.org_id AND m.rule_id = a.rule_id
      JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id`,
    sql`AND a.org_id = ${orgId} AND a.event_id IS NULL AND c.person_id IS NULL
    AND a.rule_state IN ('held_cap', 'held_unverified', 'held_paused') ${match(sql`m.chat_id`, chatId)}`,
  );
  if (messageId !== undefined) return wakeupId === undefined ? [offline] : [];
  if (wakeupId !== undefined) return [delivery, mail];
  return [fires, offline, delivery, mail, unstartedMail];
}
