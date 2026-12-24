import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { leftovers, type Topic } from "../compare/left.ts";
import { ensureNotesSchema } from "../notes/store.ts";

/** Comments become notes on the record they were on, removed ones as removed. */
/** A record can't point at a doc, so a link to one is held by the doc, which shows it from there. */
export const carryDocLinks = Effect.fn("SpaceMovein.carryDocLinks")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_doc_links (org_id, record_id, kind, target, relation, created_at)
    SELECT l.org_id, l.target, 'record', i.id, 'relates', l.created_at
    FROM avalon_record_links l
    JOIN avalon_docs d ON d.org_id = l.org_id AND d.record_id = l.target
    JOIN avalon_engine_moved m ON m.org_id = l.org_id AND m.old_id = l.record_id
    JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid
    WHERE l.org_id = ${orgId} AND l.kind = 'record'
    ON CONFLICT DO NOTHING`;
});

export const carryNotes = Effect.fn("SpaceMovein.carryNotes")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureNotesSchema();
  const moved = `(SELECT i.id FROM avalon_engine_moved m JOIN avalon_engine_ids i
    ON i.org_id = m.org_id AND i.rid = m.rid
    WHERE m.org_id = c.org_id AND m.old_id = c.record_id)`;
  yield* sql.unsafe(
    `INSERT INTO avalon_engine_record_notes (org_id, note_id, record_id, seq, author_kind, author_id,
        body, files_json, request_hash, created_at, removed_at, removed_by_kind, removed_by_id,
        coding_agent_key)
      SELECT c.org_id, c.comment_id, ${moved}, c.seq, c.author_kind, c.author_id, c.body,
        c.files_json, c.request_hash, c.created_at, c.removed_at, c.removed_by_kind, c.removed_by_id,
        c.coding_agent_key
      FROM avalon_record_comments c WHERE c.org_id = ? AND ${moved} IS NOT NULL`,
    [orgId],
  );
  yield* sql`INSERT INTO avalon_engine_record_note_files (org_id, attachment_id, note_id, record_id)
    SELECT f.org_id, f.attachment_id, f.comment_id, n.record_id FROM avalon_record_comment_files f
    JOIN avalon_engine_record_notes n ON n.org_id = f.org_id AND n.note_id = f.comment_id
    WHERE f.org_id = ${orgId}`;
});

/** Every half-finished or unmoved thing beside the records, named for the owner to say yes to. */
export const leftBeside = Effect.fn("SpaceMovein.leftBeside")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const left = leftovers();
  const ask = Effect.fnUntraced(function* (
    topic: Topic,
    rows: Effect.Effect<
      ReadonlyArray<{ readonly id: string; readonly name: string | null }>,
      SqlError.SqlError
    >,
  ) {
    for (const one of yield* rows)
      left.leave(topic, one.id, (one.name ?? "").trim() || "Something with no name");
  });
  const entry = sql.literal(`COALESCE(NULLIF(trim(r.title), '') || ' (' || r.key || ')', r.key)`);
  yield* ask(
    "outside_comments",
    sql`SELECT c.comment_id AS id, ${entry} AS name FROM avalon_record_comments c
      JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE c.org_id = ${orgId} AND c.outside_source IS NOT NULL AND c.removed_at IS NULL`,
  );
  yield* ask(
    "comments_left",
    sql`SELECT c.comment_id AS id, COALESCE(${entry}, 'an entry that is gone') AS name
      FROM avalon_record_comments c
      LEFT JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE c.org_id = ${orgId} AND c.record_id NOT IN
        (SELECT old_id FROM avalon_engine_moved WHERE org_id = ${orgId})`,
  );
  // By now a hold names its record by the new id, and one on anything else still by the old.
  yield* ask(
    "reminders_off",
    sql`SELECT h.hold_id AS id, COALESCE(${entry}, r.key, NULLIF(h.note, '')) AS name
      FROM avalon_holds h
      LEFT JOIN avalon_engine_ids i ON i.org_id = h.org_id AND i.id = h.record_id
      LEFT JOIN avalon_engine_moved m ON m.org_id = h.org_id AND m.rid = i.rid
      LEFT JOIN avalon_records r ON r.org_id = h.org_id
        AND r.record_id = COALESCE(m.old_id, h.record_id)
      WHERE h.org_id = ${orgId} AND h.lifted_at IS NULL
        AND (h.until_at IS NULL OR h.until_at > ${now})
        AND (i.rid IS NULL OR r.register_id IN ('clients', 'projects'))
      UNION ALL SELECT person_id || ' ' || fact_key, fact_key FROM avalon_pulse_snoozes
        WHERE org_id = ${orgId} AND until_at > ${now}`,
  );
  yield* ask(
    "chat_promises",
    sql`SELECT CAST(seq AS TEXT) AS id, title AS name FROM avalon_chat_promises
      WHERE org_id = ${orgId} AND state = 'open'`,
  );
  yield* ask(
    "proposed_receipts",
    sql`SELECT p.proposal_id AS id, 'Receipt for ' || COALESCE(
          json_extract(p.request_json, '$.towards'), json_extract(p.request_json, '$.invoice'),
          json_extract(p.request_json, '$.party'), 'a payment') || ', asked on '
          || date(p.proposed_at / 1000, 'unixepoch') AS name
      FROM avalon_receipt_proposals p WHERE p.org_id = ${orgId} AND p.state = 'open'`,
  );
  yield* ask(
    "proposed_lists",
    sql`SELECT proposal_id AS id, COALESCE(json_extract(definition_json, '$.name'), register_id)
        AS name FROM avalon_list_proposals WHERE org_id = ${orgId} AND defined_at IS NULL`,
  );
  yield* ask(
    "money_cards",
    sql`SELECT w.widget_id AS id, COALESCE(json_extract(w.state_json, '$.title'),
          json_extract(w.state_json, '$.question'), json_extract(w.state_json, '$.heading'),
          'A ' || replace(w.type, '_', ' ') || ' card') AS name
      FROM avalon_widgets w WHERE w.org_id = ${orgId} AND w.closed_at IS NULL
        AND json_valid(w.awaiting_json) AND json_array_length(w.awaiting_json) > 0
        AND NOT EXISTS (SELECT 1 FROM avalon_receipt_proposals p WHERE p.widget_id = w.widget_id)
        AND NOT EXISTS (SELECT 1 FROM avalon_list_proposals p WHERE p.widget_id = w.widget_id)
        AND NOT EXISTS (SELECT 1 FROM avalon_asks a WHERE a.widget_id = w.widget_id)
        AND NOT EXISTS (SELECT 1 FROM avalon_bill_reads b WHERE b.widget_id = w.widget_id)
        AND NOT EXISTS (SELECT 1 FROM avalon_recommendations a WHERE a.widget_id = w.widget_id)
        AND NOT EXISTS (SELECT 1 FROM avalon_questions q WHERE q.widget_id = w.widget_id)`,
  );
  yield* ask(
    "approvals",
    sql`SELECT action_id AS id, reason AS name FROM avalon_pending_actions
      WHERE org_id = ${orgId} AND state = 'awaiting_approval' AND expires_at > ${now}`,
  );
  yield* ask(
    "open_questions",
    sql`SELECT question_id AS id, question AS name FROM avalon_questions
        WHERE org_id = ${orgId} AND state = 'open'
      UNION ALL SELECT ask_id, question FROM avalon_asks
        WHERE org_id = ${orgId} AND ending IS NULL AND expires_at > ${now}`,
  );
  yield* ask(
    "bills_waiting",
    // A photo of several bills is read as one, then each bill in it on its own: those are what waits.
    sql`SELECT b.sha256 AS id, b.name FROM avalon_bill_reads b WHERE b.org_id = ${orgId}
        AND b.dismissed_at IS NULL AND b.record_id IS NULL AND b.state IN ('waiting', 'reading', 'read')
        AND NOT EXISTS (SELECT 1 FROM avalon_bill_reads c
          WHERE c.org_id = b.org_id AND c.parent_sha256 = b.sha256)`,
  );
  yield* ask(
    "social_posts",
    sql`SELECT post_id AS id, substr(caption, 1, 60) AS name FROM avalon_social_posts
      WHERE org_id = ${orgId} AND url IS NULL AND service_post_id IS NULL AND at_ms > ${now}`,
  );
  yield* ask(
    "watches",
    sql`SELECT watch_id AS id, about AS name FROM avalon_watches
      WHERE org_id = ${orgId} AND state = 'open'`,
  );
  yield* ask(
    "processes",
    sql`SELECT process_id AS id, COALESCE(NULLIF(source, ''), event) AS name
      FROM avalon_space_processes WHERE org_id = ${orgId} AND status = 'active'`,
  );
  yield* ask(
    "ledger_entries",
    sql`SELECT e.entry_id AS id, COALESCE(NULLIF(e.title, ''), e.number, e.kind) AS name
      FROM avalon_money_entries e WHERE e.org_id = ${orgId} AND NOT EXISTS (SELECT 1
        FROM avalon_engine_moved m WHERE m.org_id = e.org_id AND m.old_id = e.source_record_id)`,
  );
  yield* ask(
    "recommendations",
    sql`SELECT rec_id AS id, noticed AS name FROM avalon_recommendations
      WHERE org_id = ${orgId} AND state = 'open' AND ended_at IS NULL`,
  );
  yield* ask(
    "screens",
    sql`WITH named AS (SELECT space_id, COALESCE((SELECT n.body_json ->> '$.name'
            FROM avalon_space_shapes n WHERE n.org_id = s.org_id AND n.space_id = s.space_id
              AND n.body_json ->> '$.name' <> '' ORDER BY n.set_at DESC, n.rev DESC LIMIT 1),
          space_id) AS name
        FROM avalon_space_shapes s WHERE org_id = ${orgId} GROUP BY space_id)
      SELECT 'shape ' || space_id AS id, name FROM named
      UNION ALL SELECT 'editor ' || e.space_id || ' ' || e.person_id,
          COALESCE(p.display_name, p.handle, 'Someone') || ' could arrange '
            || COALESCE((SELECT name FROM named WHERE space_id = e.space_id), e.space_id)
        FROM avalon_space_editors e
        LEFT JOIN avalon_people p ON p.org_id = e.org_id AND p.person_id = e.person_id
        WHERE e.org_id = ${orgId}
      UNION ALL SELECT 'section ' || (j.value ->> '$.id'),
          'The section ' || (j.value ->> '$.id') || ' was switched off'
        FROM avalon_company_shell s, json_each(s.shell_json) j
        WHERE s.org_id = ${orgId} AND j.value ->> '$.on' = 0
      UNION ALL SELECT 'bar ' || b.audience, 'The sections '
          || COALESCE(p.display_name, p.handle, 'an owner') || ' picked for the bar'
        FROM avalon_space_bars b LEFT JOIN avalon_people p ON p.org_id = b.org_id
          AND b.audience = 'person:' || p.person_id
        WHERE b.org_id = ${orgId}`,
  );
  return left.all();
});
