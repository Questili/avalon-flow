import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { MINUTE_MS } from "../durations.ts";
import { dataDir, readAlive, readMark, removeMark, type WentBackMark } from "./mark.ts";

/**
 * How far the server's last minute may run past the database's own before the database must be an
 * older one. Both are written each minute, and a power cut can cost the database its last writes.
 */
const ALIVE_SLACK_MS = 5 * MINUTE_MS;
/** Reading the replaced database never holds up the start: past this it counts as gone. */
const LOOK_LIMIT = "10 seconds";

/**
 * Where everything people and agents write leaves a count: each is one indexed read, however
 * large the company. The same counts in both databases mean that nothing was written in between.
 */
const written = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    SELECT 'chat:' || org_id || ':' || chat_id AS log, change_seq AS at FROM avalon_chats
    UNION ALL SELECT 'records', MAX(seq) FROM avalon_engine_changes
    UNION ALL SELECT 'lists', MAX(seq) FROM avalon_record_changes
    UNION ALL SELECT 'docs', MAX(seq) FROM avalon_doc_changes
    UNION ALL SELECT 'files', MAX(seq) FROM avalon_file_changes
    UNION ALL SELECT 'memory', MAX(seq) FROM avalon_memory_slot_versions
    UNION ALL SELECT 'threads', MAX(sequence) FROM orchestration_v2_events
    UNION ALL SELECT 'person:' || org_id || ':' || person_id || ':' || access, removed_at
      FROM avalon_people
    ORDER BY log`;
});

/** Whether anything was written after the copy. True when the replaced database can't say. */
const wroteSince = Effect.fn("WentBack.wroteSince")(function* (mark: WentBackMark) {
  if (mark.lost === "nothing") return false;
  if (mark.replaced === null) return true;
  const ours = yield* written;
  return yield* written.pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: mark.replaced, readonly: true })),
    Effect.map((theirs) => JSON.stringify(theirs) !== JSON.stringify(ours)),
    Effect.timeout(LOOK_LIMIT),
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't read the database this copy replaced", { cause }).pipe(
        Effect.as(true),
      ),
    ),
  );
});

/** The mark a script left, or what the server notices itself: its database is older than it is. */
const findMark = Effect.fn("WentBack.findMark")(function* (dir: string, now: number) {
  const mark = readMark(dir, now);
  if (mark !== undefined) return mark;
  const alive = readAlive(dir);
  if (alive === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    at: number | null;
  }>`SELECT MAX(last_alive_at) AS at FROM avalon_org_state`;
  if (row?.at == null || alive - row.at <= ALIVE_SLACK_MS) return undefined;
  return {
    history: `noticed-${row.at}-${alive}`,
    road: "noticed",
    lost: "after_copy" as const,
    copyAt: row.at,
    putBackAt: now,
    replaced: null,
  } satisfies WentBackMark;
});

/**
 * Takes in that this database is an earlier copy, once, before any service reads it. Every chat's
 * change counter moves past any it ever gave out, and the chat counts as cleared up to there, so a
 * phone that was ahead drops what it holds and reads the chat again. Every version of the app does
 * that. Downtime counts from when the copy was put back: what came before isn't downtime but gone.
 */
export const takeIn = Effect.fn("WentBack.takeIn")(function* () {
  const dir = yield* dataDir;
  if (dir === undefined) return;
  const now = yield* Clock.currentTimeMillis;
  const mark = yield* findMark(dir, now);
  if (mark === undefined) return;
  const lost = yield* wroteSince(mark);
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const taken = yield* sql`INSERT INTO avalon_went_back
          (org_id, history_id, road, copy_at, put_back_at, lost, told_at)
        SELECT o.org_id, ${mark.history}, ${mark.road},
          COALESCE(${mark.copyAt}, CASE WHEN s.last_alive_at < ${mark.putBackAt} THEN s.last_alive_at END),
          ${mark.putBackAt}, ${lost ? 1 : 0}, ${lost ? null : now}
        FROM avalon_orgs o LEFT JOIN avalon_org_state s ON s.org_id = o.org_id WHERE 1
        ON CONFLICT (org_id, history_id) DO NOTHING RETURNING org_id`;
      if (!lost || taken.length === 0) return;
      // A counter moves slower than one a millisecond, so the time now is past all it gave out.
      yield* sql`UPDATE avalon_chats SET change_seq = MAX(change_seq + 1, ${now}),
        cleared_change_seq = MAX(change_seq + 1, ${now})`;
      // Messages nobody had answered in the copy are still looked for from its own last minute.
      yield* sql`UPDATE avalon_org_state SET
          offline_notices_json = CASE WHEN EXISTS (
            SELECT 1 FROM json_each(offline_notices_json)
            WHERE json_type(value, '$.chatRecoveryFrom') = 'integer'
          ) THEN offline_notices_json ELSE json_insert(
            offline_notices_json, '$[#]', json_object('chatRecoveryFrom', last_alive_at)) END,
          last_alive_at = ${mark.putBackAt}
        WHERE last_alive_at < ${mark.putBackAt}`;
    }),
  );
  yield* Effect.sync(() => removeMark(dir));
  yield* Effect.logWarning("Avalon went back to an earlier copy", {
    road: mark.road,
    history: mark.history,
    lost,
  });
});
