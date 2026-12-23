import { capText } from "../text.ts";
import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { liveConnections, sendAsOf } from "../connections/ConnectionRows.ts";
import { shortHash } from "../shortHash.ts";
import { mailProviderOf } from "../connections/mailProviders.ts";
import type { SenderCheckReason, SenderCheckVerdict } from "../connections/MailText.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../durations.ts";
import type { ArrivalClass, ArrivalContact, ArrivalRows } from "./classify.ts";

/**
 * A watched mailbox gets one row per message. The ledger keeps sender address, class, reason
 * and provider ids, never a subject or body, for 30 days.
 */
const KEEP_MS = 30 * DAY_MS;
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
 * Avalon's rows that classify decides on, read in the feed's transaction. With `senders` (as
 * `senderOf` gives them), only those addresses' contacts: classify looks up no other.
 */
export const rowsFor = Effect.fn("AvalonArrivalStore.rows")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
  own: ReadonlyArray<string>,
  senders?: ReadonlyArray<string>,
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
  const fromSender = (value: string) =>
    senders === undefined ? sql`1 = 1` : sql`${sql.literal(value)} IN ${sql.in(senders)}`;
  // A main address is found by index (K286), others among contacts that keep several, and each
  // contact by its key: never a walk of every contact. INDEXED BY and CROSS JOIN hold that plan.
  const contacts =
    senders?.length === 0
      ? []
      : yield* sql<ArrivalContact & { email: string; main: number }>`SELECT
      lower(e.value) AS email, e.key = 'email' AS main, r.key, r.title,
      c.record_id AS "clientId", c.key AS "clientKey", c.title AS "clientTitle"
    FROM (SELECT r2.record_id, 'email' AS key, json_extract(r2.fields_json, '$.email') AS value
          FROM avalon_records r2 INDEXED BY idx_avalon_records_contact_email
          WHERE r2.org_id = ${orgId} AND r2.register_id = 'contacts'
            AND ${fromSender("lower(json_extract(r2.fields_json, '$.email'))")}
        UNION ALL SELECT r2.record_id, 'emails', j.value
          FROM avalon_records r2 INDEXED BY idx_avalon_records_contact_emails,
            json_each(r2.fields_json, '$.emails') j
          WHERE r2.org_id = ${orgId} AND r2.register_id = 'contacts'
            AND json_type(r2.fields_json, '$.emails') IS NOT NULL
            AND ${fromSender("lower(j.value)")}) e
      CROSS JOIN avalon_records r ON r.org_id = ${orgId} AND r.record_id = e.record_id
      LEFT JOIN avalon_records c ON c.org_id = r.org_id AND c.record_id = r.party_id
        AND c.register_id = 'clients'
    WHERE r.register_id = 'contacts' AND r.state = 'open'
      AND e.value IS NOT NULL
    ORDER BY main, r.key`;
  // `+r.key`: sort the open entries the register index finds, never walk every entry by key.
  const money = yield* sql<{ key: string; list: string; number: unknown; shown: number }>`SELECT
      r.key, r.register_id AS list, json_extract(r.fields_json, '$.number') AS number,
      (SELECT COUNT(*) FROM avalon_records o WHERE o.org_id = r.org_id
        AND json_extract(o.fields_json, '$.number') = trim(json_extract(r.fields_json, '$.number')))
        AS shown
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id IN ('invoices', 'quotes')
      AND r.state IN ('open', 'waiting')
    ORDER BY +r.key`;
  return {
    own: addresses,
    sentThreads: new Map(
      sent.flatMap((row) => (row.threadId === null ? [] : [[row.threadId, row.agentId] as const])),
    ),
    // A contact's main address wins; another one only where no main one has it (as the watch).
    contacts: new Map(contacts.map((row) => [row.email, row])),
    money: money.map((row) => ({
      key: row.key,
      list: row.list,
      number: typeof row.number === "string" ? row.number : null,
      unique: row.shown === 1,
    })),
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
        AND (((class IS NOT 'gap' AND state != 'new') OR retry_at IS NULL) AND state != 'looking' OR NOT EXISTS (
          SELECT 1 FROM avalon_connections c WHERE c.org_id = avalon_arrivals.org_id
            AND c.connection_id = avalon_arrivals.connection_id AND c.removed_at IS NULL
            AND c.person_id IS NULL
        ))
      ORDER BY noticed_at LIMIT 5000)`;
});
