import type * as NodeSqlite from "node:sqlite";

export interface Moment {
  readonly at: number;
  readonly kind: string;
  readonly ref: string;
  readonly code: string;
  readonly chatId: string | null;
  readonly personId: string | null;
}

export function recordedMoments(db: NodeSqlite.DatabaseSync, orgId: string): ReadonlyArray<Moment> {
  return db
    .prepare(`
    WITH
      wake_event AS (
        SELECT w.wakeup_id, w.org_id, w.started_at AS at, w.status, w.thread_id,
          i.original_status,
          (SELECT e.event_id FROM json_each(w.event_ids) j
            JOIN kin_events e ON e.org_id = w.org_id AND e.event_id = j.value
            ORDER BY j.key LIMIT 1) AS event_id
        FROM kin_wakeups w
        LEFT JOIN kin_replay_interruptions i ON i.kind = 'wakeup' AND i.id = w.wakeup_id
        WHERE w.org_id = ?1
      ),
      addressed_events AS (
        SELECT e.event_id, e.state, e.received_at, e.attempts,
          json_extract(e.json, '$.chatId') AS chat,
          coalesce(m.author_person_id, json_extract(e.json, '$.provenance.personId')) AS person,
          m.seq, m.message_id
        FROM kin_events e
        LEFT JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
        WHERE e.org_id = ?1
      ),
      moments(at, kind, ref, code, chatId, personId) AS (
        SELECT h.at, 'refusal', coalesce(h.wakeup_id, cast(h.rowid AS text)), h.rule,
          e.chat, coalesce(h.person_id, e.person)
        FROM kin_gate_hits h LEFT JOIN wake_event w ON w.wakeup_id = h.wakeup_id
        LEFT JOIN addressed_events e ON e.event_id = w.event_id
        WHERE h.org_id = ?1
        UNION ALL
        SELECT w.at, 'turn', w.wakeup_id, coalesce(w.original_status, w.status), e.chat, e.person
        FROM wake_event w LEFT JOIN addressed_events e ON e.event_id = w.event_id
        WHERE w.status IN ('failed', 'interrupted', 'timed_out')
        UNION ALL
        SELECT received_at, 'retry', event_id, 'retried', chat, person
        FROM addressed_events WHERE attempts > 0
        UNION ALL
        SELECT e.received_at, 'unanswered', e.message_id, e.state, e.chat, e.person
        FROM addressed_events e JOIN kin_chats c ON c.org_id = ?1 AND c.chat_id = e.chat
        WHERE e.person IS NOT NULL AND e.message_id IS NOT NULL AND c.lead_agent_id IS NOT NULL
          AND e.state IN ('failed', 'expired') AND NOT EXISTS (
            SELECT 1 FROM kin_messages m WHERE m.org_id = ?1 AND m.chat_id = e.chat
            AND m.seq > e.seq AND m.author_kind = 'agent'
          )
        UNION ALL
        SELECT held_at, 'held', hold_id,
          CASE WHEN delivered_at IS NULL THEN 'undelivered' ELSE 'delivered' END, chat_id, person_id
        FROM kin_held_posts WHERE org_id = ?1
        UNION ALL
        SELECT json_extract(before_json, '$.held_at'), 'held', json_extract(before_json, '$.hold_id'),
          'sealed_at_import', json_extract(before_json, '$.chat_id'), json_extract(before_json, '$.person_id')
        FROM kin_replay_parked WHERE source = 'kin_held_posts' AND json_extract(before_json, '$.org_id') = ?1
        UNION ALL
        SELECT coalesce(i.consumed_at, i.received_at), 'reminder', i.fire_id,
          json_extract(i.outcome_json, '$.outcome'), s.chat_id,
          coalesce(json_extract(i.payload_json, '$.payload.subject.person'), s.said_by)
        FROM kin_trigger_inbox i LEFT JOIN kin_schedules s
          ON s.org_id = i.org_id AND s.task_id = json_extract(i.payload_json, '$.payload.subject.itemId')
        WHERE i.org_id = ?1 AND json_extract(i.payload_json, '$.payload.kind') = 'time'
          AND json_extract(i.outcome_json, '$.outcome') IN ('skipped', 'failed')
        UNION ALL
        SELECT s.at, 'skipped', s.ref, s.reason, m.chat_id, m.author_person_id
        FROM kin_offline_skips s LEFT JOIN kin_messages m
          ON s.kind = 'message' AND m.org_id = s.org_id AND m.message_id = s.ref
        WHERE s.org_id = ?1
        UNION ALL
        SELECT h.created_at, 'handoff', h.message_id, 'from-agent', m.chat_id, coalesce(m.author_person_id, m.author_owner_person_id)
        FROM kin_handoffs h LEFT JOIN kin_messages m
          ON m.org_id = h.org_id AND m.message_id = h.message_id
        WHERE h.org_id = ?1
        UNION ALL
        SELECT h.created_at, 'handoff', h.message_id, 'to-agent', h.to_chat_id, a.owner_person_id
        FROM kin_handoffs h LEFT JOIN kin_agents a ON a.org_id = h.org_id AND a.agent_id = h.to_agent_id
        WHERE h.org_id = ?1 AND h.to_chat_id IS NOT NULL
      )
    SELECT * FROM moments WHERE at IS NOT NULL
    ORDER BY at ASC, kind ASC, ref ASC, code ASC, chatId ASC, personId ASC
  `)
    .all({ "?1": orgId }) as unknown as ReadonlyArray<Moment>;
}
