import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { sha256Hex } from "../../shortHash.ts";
import type { BroughtOver, LeftOut } from "../compare/bringOver.ts";
import { ensureNotesSchema } from "../notes/store.ts";

/**
 * Comments become notes on the record they were on, removed ones as removed; what a record said
 * that no field holds becomes one note under them, by the owner who moved the company.
 */
export const carryNotes = Effect.fn("SpaceMovein.carryNotes")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: string;
  readonly now: number;
  readonly brought: BroughtOver;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, brought } = input;
  yield* ensureNotesSchema();
  const moved = `(SELECT i.id FROM avalon_engine_moved m JOIN avalon_engine_ids i
    ON i.org_id = m.org_id AND i.rid = m.rid
    WHERE m.org_id = c.org_id AND m.old_id = c.record_id)`;
  yield* sql.unsafe(
    `INSERT INTO avalon_engine_record_notes (org_id, note_id, record_id, seq, author_kind, author_id,
        body, files_json, request_hash, created_at, removed_at, removed_by_kind, removed_by_id)
      SELECT c.org_id, c.comment_id, ${moved}, c.seq, c.author_kind, c.author_id, c.body,
        c.files_json, c.request_hash, c.created_at, c.removed_at, c.removed_by_kind, c.removed_by_id
      FROM avalon_record_comments c WHERE c.org_id = ? AND ${moved} IS NOT NULL`,
    [orgId],
  );
  yield* sql`INSERT INTO avalon_engine_record_note_files (org_id, attachment_id, note_id, record_id)
    SELECT f.org_id, f.attachment_id, f.comment_id, n.record_id FROM avalon_record_comment_files f
    JOIN avalon_engine_record_notes n ON n.org_id = f.org_id AND n.note_id = f.comment_id
    WHERE f.org_id = ${orgId}`;
  for (const [oldId, lines] of brought.told) {
    const recordId = brought.idOf.get(oldId)!;
    const body = `Kept from before the move to Spaces:\n${lines.join("\n")}`;
    yield* sql`INSERT INTO avalon_engine_record_notes (org_id, note_id, record_id, seq, author_kind,
        author_id, body, request_hash, created_at)
      VALUES (${orgId}, ${`enote_${sha256Hex(`${orgId}\nmovein\n${oldId}`).slice(0, 24)}`},
        ${recordId}, (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_engine_record_notes
          WHERE org_id = ${orgId} AND record_id = ${recordId}),
        'person', ${input.by}, ${body}, ${sha256Hex(body)}, ${input.now})`;
  }
});

/** What about comments and the old screens' own state the owner has to say yes to losing sight of. */
export const leftBeside = Effect.fn("SpaceMovein.leftBeside")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const out: Array<LeftOut> = [];
  const ask = Effect.fnUntraced(function* (
    what: string,
    why: string,
    rows: Effect.Effect<ReadonlyArray<{ key: string | null }>, SqlError.SqlError>,
  ) {
    const found = yield* Effect.orDie(rows);
    if (found.length > 0)
      out.push({
        what,
        why,
        count: found.length,
        keys: [...new Set(found.map((one) => one.key ?? "no name"))].toSorted(),
      });
  });
  yield* ask(
    "Comments holding words from outside the company",
    "They came over, but a note has no mark that says an agent must not trust it.",
    sql<{ key: string }>`SELECT r.key FROM avalon_record_comments c
      JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE c.org_id = ${orgId} AND c.outside_source IS NOT NULL AND r.register_id <> 'docs'
        AND c.removed_at IS NULL`,
  );
  yield* ask(
    "Comments on entries that stay behind",
    "Their entry stays behind too.",
    sql<{ key: string }>`SELECT r.key FROM avalon_record_comments c
      JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE c.org_id = ${orgId} AND r.register_id <> 'docs' AND c.record_id NOT IN
        (SELECT old_id FROM avalon_engine_moved WHERE org_id = ${orgId})`,
  );
  yield* ask(
    "Reminders put off until a day",
    "One on a client or a project put off everything under it, and now only itself. One on something else than an entry is lost.",
    sql<{ key: string | null }>`SELECT r.key FROM avalon_holds h
      LEFT JOIN avalon_records r ON r.org_id = h.org_id AND r.record_id = h.record_id
      WHERE h.org_id = ${orgId} AND h.lifted_at IS NULL
        AND (r.register_id IN ('clients', 'projects') OR h.record_id NOT IN
          (SELECT i.id FROM avalon_engine_ids i WHERE i.org_id = ${orgId}))
      UNION ALL SELECT fact_key FROM avalon_pulse_snoozes WHERE org_id = ${orgId}
        AND until_at > unixepoch('subsec') * 1000`,
  );
  yield* ask(
    "Open promises noticed in chats",
    "Make each a task, or drop it, before the move.",
    sql<{ key: string }>`SELECT title AS key FROM avalon_chat_promises
      WHERE org_id = ${orgId} AND state = 'open'`,
  );
  yield* ask(
    "Receipts waiting for a yes on a card",
    "Answer the card before the move; after it, the card has nothing to write to.",
    sql<{ key: string }>`SELECT proposal_id AS key FROM avalon_receipt_proposals
      WHERE org_id = ${orgId} AND state = 'open'`,
  );
  return out;
});
