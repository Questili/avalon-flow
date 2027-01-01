import { capText } from "../text.ts";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { liveConnections, sendAsOf } from "../connections/ConnectionRows.ts";
import { shortHash } from "../shortHash.ts";
import { mailProviderOf } from "../connections/mailProviders.ts";
import type { SenderCheckReason, SenderCheckVerdict } from "../connections/MailText.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../durations.ts";
import type { ArrivalClass, ArrivalRows } from "./classify.ts";
import { contactsAt, papersNamed } from "./spaceMatches.ts";

/**
 * A watched mailbox gets one row per message. The ledger keeps sender address, class, reason
 * and provider ids, never a subject or body, for 30 days; a rule's mail can stay longer, below.
 */
const KEEP_MS = 30 * DAY_MS;
/**
 * Mail held at a rule's limit waits for next month: a 31-day one, and a server off over the 1st.
 * It stays as long once it has run, since clearing a mail clears its run from the rule's list.
 */
export const KEEP_RULE_MAIL_MS = 35 * DAY_MS;
/** A message that keeps failing to read is retried later each time, then daily; never dropped. */
const PARKED_RETRY_MS = [MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS, 2 * HOUR_MS, DAY_MS];
const PARKED_PER_READ = 20;

export const arrivalIdOf = (orgId: AvalonOrgId, connectionId: string, messageId: string) =>
  `arr_${shortHash([orgId, connectionId, messageId].join("\0"), 32)}`;
/** The same message in any mailbox of the org: its Message-ID with the sender it claims. */
export const mailKeyOf = (orgId: AvalonOrgId, from: string, internetId: string | null) =>
  internetId === null || internetId.trim() === ""
    ? null
    : shortHash([orgId, from.toLowerCase(), internetId.trim()].join("\0"), 32);

/**
 * Avalon's rows that classify decides on, read in the feed's transaction: for `senders` (as
 * `senderOf` gives them), only those addresses' contacts, and the papers `subjects` may name.
 */
export const rowsFor = Effect.fn("AvalonArrivalStore.rows")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  own: ReadonlyArray<string>,
  senders: ReadonlyArray<string>,
  subjects: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const addresses = new Set(own.map((address) => address.toLowerCase()));
  for (const other of yield* liveConnections(orgId)) {
    if (mailProviderOf(other) === undefined) continue;
    if (other.accountLabel !== null) addresses.add(other.accountLabel.toLowerCase());
    for (const entry of sendAsOf(other)) addresses.add(entry.address.toLowerCase());
  }
  const sent = yield* sql<{ threadId: string | null; agentId: string }>`SELECT
      COALESCE(json_extract(result_json, '$.threadId'), json_extract(payload_json, '$.threadId'))
        AS "threadId", agent_id AS "agentId"
    FROM avalon_connection_asks
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND state = 'sent'
    ORDER BY done_at, ask_id`;
  return {
    own: addresses,
    sentThreads: new Map(
      sent.flatMap((row) => (row.threadId === null ? [] : [[row.threadId, row.agentId] as const])),
    ),
    contacts: yield* contactsAt(orgId, senders),
    money: yield* papersNamed(orgId, subjects),
  } satisfies ArrivalRows;
});

/** Which of these provider ids this mailbox already has a row for, in any state. */
export const known = Effect.fn("AvalonArrivalStore.known")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  messageIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  if (messageIds.length === 0) return new Set<string>();
  const rows = yield* sql<{
    messageId: string;
  }>`SELECT message_id AS "messageId" FROM avalon_arrivals
    WHERE org_id = ${orgId} AND connection_id = ${connectionId}
      AND message_id IN ${sql.in(messageIds)}
    ORDER BY message_id`;
  return new Set(rows.map((row) => row.messageId));
});

const encodeThreads = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

export const latestByThread = Effect.fn("AvalonArrivalStore.latestByThread")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  threadIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const encoded = yield* encodeThreads(threadIds);
  const rows = yield* sql<{
    threadId: string;
    class: ArrivalClass;
    reason: string | null;
    senderCheck: SenderCheckVerdict | null;
    senderCheckReason: SenderCheckReason | null;
  }>`
    SELECT thread_id AS "threadId", class, reason, sender_check AS "senderCheck",
      sender_check_reason AS "senderCheckReason" FROM (
      SELECT thread_id, class, reason, sender_check, sender_check_reason, ROW_NUMBER() OVER (
        PARTITION BY thread_id ORDER BY received_at DESC, noticed_at DESC, message_id DESC
      ) AS rank
      FROM avalon_arrivals WHERE org_id = ${orgId} AND connection_id = ${connectionId}
        AND class IS NOT NULL AND thread_id IN (SELECT value FROM json_each(${encoded}))
    ) WHERE rank = 1`;
  return new Map(rows.map((row) => [row.threadId, row]));
});

export type Parked = {
  readonly arrivalId: string;
  readonly messageId: string;
  readonly noticedAt: number;
  readonly tries: number;
};
export const parkedDue = Effect.fn("AvalonArrivalStore.parkedDue")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Parked>`SELECT arrival_id AS "arrivalId", message_id AS "messageId",
      noticed_at AS "noticedAt", tries FROM avalon_arrivals
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND state = 'parked'
      AND retry_at <= ${now}
    ORDER BY retry_at, arrival_id LIMIT ${PARKED_PER_READ}`;
});

/** A message named that wouldn't read: kept, and read again later. */
export const park = Effect.fn("AvalonArrivalStore.park")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  change: { readonly messageId: string; readonly threadId: string | null },
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, thread_id,
      noticed_at, state, tries, retry_at)
    VALUES (${orgId}, ${arrivalIdOf(orgId, connectionId, change.messageId)}, ${connectionId},
      ${change.messageId}, ${change.threadId}, ${now}, 'parked', 1, ${now + PARKED_RETRY_MS[0]!})
    ON CONFLICT DO NOTHING`;
});
export const parkedAgain = Effect.fn("AvalonArrivalStore.parkedAgain")(function* (
  orgId: AvalonOrgId,
  parked: Parked,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const wait = PARKED_RETRY_MS[Math.min(parked.tries, PARKED_RETRY_MS.length - 1)]!;
  yield* sql`UPDATE avalon_arrivals SET tries = tries + 1, retry_at = ${now + wait}
    WHERE org_id = ${orgId} AND arrival_id = ${parked.arrivalId} AND state = 'parked'`;
});

type Arrived = {
  readonly arrivalId: string;
  readonly connectionId: string;
  readonly messageId: string;
  readonly threadId: string;
  readonly mailKey: string | null;
  readonly fromAddress: string | null;
  readonly receivedAt: number;
  readonly class: ArrivalClass;
  readonly reason: string;
  readonly needsLook: boolean;
  readonly hasFile: boolean | null;
  readonly senderCheck: SenderCheckVerdict | null;
  readonly senderCheckReason?: SenderCheckReason | null;
};

/** Only the first insert or transition out of parked claims a message. */
export const claim = Effect.fn("AvalonArrivalStore.claim")(function* (
  orgId: AvalonOrgId,
  arrived: Arrived,
  now: number,
  parked: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  const state = arrived.needsLook ? "new" : "settled";
  const outcome = arrived.needsLook ? null : "nothing";
  const settledAt = arrived.needsLook ? null : now;
  const reason = capText(arrived.reason, 200);
  const hasFile = arrived.hasFile === null ? null : Number(arrived.hasFile);
  const senderCheckReason = arrived.senderCheckReason ?? null;
  const made = parked
    ? yield* sql`UPDATE avalon_arrivals SET thread_id = ${arrived.threadId},
          mail_key = ${arrived.mailKey}, from_address = ${arrived.fromAddress},
          received_at = ${arrived.receivedAt}, class = ${arrived.class},
          has_file = ${hasFile}, sender_check = ${arrived.senderCheck},
          sender_check_reason = ${senderCheckReason},
          state = ${state},
          outcome = ${outcome}, reason = ${reason}, settled_at = ${settledAt}, retry_at = NULL
        WHERE org_id = ${orgId} AND arrival_id = ${arrived.arrivalId} AND state = 'parked'
        RETURNING arrival_id`
    : yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
          thread_id, mail_key, from_address, received_at, noticed_at, class, state, outcome,
          reason, settled_at, has_file, sender_check, sender_check_reason)
        VALUES (${orgId}, ${arrived.arrivalId}, ${arrived.connectionId}, ${arrived.messageId},
          ${arrived.threadId}, ${arrived.mailKey}, ${arrived.fromAddress}, ${arrived.receivedAt},
          ${now}, ${arrived.class}, ${state}, ${outcome}, ${reason}, ${settledAt}, ${hasFile},
          ${arrived.senderCheck}, ${senderCheckReason})
        ON CONFLICT DO NOTHING RETURNING arrival_id`;
  return made.length > 0;
});

/** Close a parked arrival that no longer needs a read. */
export const settleNothing = Effect.fn("AvalonArrivalStore.settleNothing")(function* (
  orgId: AvalonOrgId,
  arrivalId: string,
  reason: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_arrivals SET state = 'settled', outcome = 'nothing',
      reason = ${capText(reason, 200)}, agent_id = NULL, event_id = NULL, settled_at = ${now},
      retry_at = NULL
    WHERE org_id = ${orgId} AND arrival_id = ${arrivalId} AND state = 'parked'`;
});

export const recordedElsewhere = Effect.fn("AvalonArrivalStore.recordedElsewhere")(function* (
  orgId: AvalonOrgId,
  mailKey: string | null,
  arrivalId: string,
) {
  if (mailKey === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ found: number }>`SELECT EXISTS (
    SELECT 1 FROM avalon_arrivals
    WHERE org_id = ${orgId} AND mail_key = ${mailKey} AND arrival_id != ${arrivalId}
  ) AS found`;
  return row?.found === 1;
});

/** A stretch the feed couldn't see, as one row, so it isn't passed off as quiet. */
export const gap = Effect.fn("AvalonArrivalStore.gap")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  window: { readonly from: number; readonly to: number },
  reason: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at,
      received_at, class, state, outcome, reason, settled_at, retry_at)
    VALUES (${orgId}, ${`gap_${shortHash([orgId, connectionId, String(window.from)].join("\0"), 32)}`}, ${connectionId},
      ${`gap:${window.from}`}, ${window.to}, ${window.from}, 'gap', 'settled', 'nothing',
      ${capText(reason, 200)}, ${window.to}, ${window.to})
    ON CONFLICT DO NOTHING`;
});

/** Parked mail, and held mail and pending gap work of a live company mailbox, outlive retention. */
export const prune = Effect.fn("AvalonArrivalStore.prune")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  // Retention scans every org, bounded by the batch.
  yield* sql`DELETE FROM avalon_arrivals WHERE rowid IN (SELECT rowid FROM avalon_arrivals
      WHERE noticed_at < ${now - KEEP_MS} AND state != 'parked'
        AND (noticed_at < ${now - KEEP_RULE_MAIL_MS} OR (rule_state IS NOT 'held_cap'
          AND NOT EXISTS (SELECT 1 FROM avalon_mail_rule_runs r
            JOIN avalon_events e ON e.org_id = r.org_id AND e.event_id = r.event_id
            WHERE r.org_id = avalon_arrivals.org_id AND r.arrival_id = avalon_arrivals.arrival_id
              AND e.received_at >= ${now - KEEP_MS})))
        AND (((class IS NOT 'gap' AND state != 'new') OR retry_at IS NULL) AND state != 'looking' OR NOT EXISTS (
          SELECT 1 FROM avalon_connections c WHERE c.org_id = avalon_arrivals.org_id
            AND c.connection_id = avalon_arrivals.connection_id AND c.removed_at IS NULL
            AND c.person_id IS NULL
        ))
      ORDER BY noticed_at LIMIT 5000)`;
});
