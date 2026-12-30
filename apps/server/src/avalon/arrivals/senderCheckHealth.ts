import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { DAY_MS } from "../durations.ts";
import { capText } from "../text.ts";

/**
 * Per connected mailbox, flag when at least 10 inbound mails in 7 days arrived and more than 80%
 * had an unreadable sender-check stamp, unless the 3 newest mails all had readable stamps.
 */
const SENDER_CHECK_HEALTH_WINDOW_MS = 7 * DAY_MS;
const SENDER_CHECK_HEALTH_MIN_MAILS = 10;
const SENDER_CHECK_HEALTH_MIN_PERCENT = 80;
const SENDER_CHECK_HEALTH_RECOVERY_PASSES = 3;
// Only reasons meaning the stamp itself could not be read. Rows with no_dmarc_for_domain,
// no_compauth (e.g. internal/forwarded Microsoft mail), or pre-K306 NULL reasons never trip it.
const UNREADABLE_STAMP_REASONS = ["no_stamp", "multiple_stamps", "unknown_stamp"] as const;
const UNREADABLE_STAMP_REASON_SET: ReadonlySet<string> = new Set(UNREADABLE_STAMP_REASONS);

const isUnreadableStamp = (senderCheck: string, reason: string | null) =>
  senderCheck === "not checked" && reason !== null && UNREADABLE_STAMP_REASON_SET.has(reason);

export type UnreadableSenderCheckMailbox = {
  readonly connectionId: string;
  readonly personId: string | null;
  readonly mailbox: string;
  readonly unreadable: number;
  readonly total: number;
  readonly since: number;
};

const mailboxName = (label: string, accountLabel: string | null) => {
  const clean = (text: string) => text.replace(/\s+/g, " ").trim();
  const account = accountLabel === null ? "" : clean(accountLabel);
  const name = clean(label);
  if (account !== "" && name !== "" && account.toLowerCase() !== name.toLowerCase())
    return capText(`${account} (${name})`, 280);
  return capText(account || name || "Mailbox", 280);
};

export const senderCheckHealthLine = (row: UnreadableSenderCheckMailbox) =>
  row.personId === null
    ? `${row.mailbox}: Avalon Flow couldn't read the mail server's sender check on ${row.unreadable} of ${row.total} mails this week. Bank mail and bills from it wait for you to confirm them.`
    : `${row.mailbox}: Avalon Flow couldn't read the mail server's sender check on ${row.unreadable} of ${row.total} mails this week.`;

export const unreadableSenderCheckMailboxes = Effect.fn("AvalonArrivals.unreadableSenderChecks")(
  function* (
    orgId: AvalonOrgId,
    now: number,
    options?: { readonly until?: number; readonly includePersonal?: boolean },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const since = now - SENDER_CHECK_HEALTH_WINDOW_MS;
    const upper = options?.until === undefined ? sql`` : sql`AND a.noticed_at <= ${options.until}`;
    const recentUpper =
      options?.until === undefined ? sql`` : sql`AND noticed_at <= ${options.until}`;
    const scope = options?.includePersonal === true ? sql`` : sql`AND c.person_id IS NULL`;
    const candidates = yield* sql<{
      connectionId: string;
      personId: string | null;
      label: string;
      accountLabel: string | null;
      total: number;
      unreadable: number;
      since: number;
    }>`SELECT c.connection_id AS "connectionId", c.person_id AS "personId", c.label,
        c.account_label AS "accountLabel",
        COUNT(*) AS total,
        SUM(CASE WHEN a.sender_check = 'not checked'
          AND a.sender_check_reason IN ${sql.in(UNREADABLE_STAMP_REASONS)} THEN 1 ELSE 0 END) AS unreadable,
        MIN(CASE WHEN a.sender_check = 'not checked'
          AND a.sender_check_reason IN ${sql.in(UNREADABLE_STAMP_REASONS)} THEN a.noticed_at END) AS since
      FROM avalon_connections c
      JOIN avalon_arrivals a ON a.org_id = c.org_id AND a.connection_id = c.connection_id
      WHERE c.org_id = ${orgId} AND c.preset IN ${sql.in(MAIL_PRESETS)}
        AND c.removed_at IS NULL ${scope}
        AND a.noticed_at > ${since} ${upper}
        AND a.state != 'parked' AND a.class NOT IN ('gap', 'own')
        AND a.sender_check IS NOT NULL
        AND NOT (a.sender_check = 'not checked' AND a.sender_check_reason IS NULL)
        AND (a.sender_check_reason IS NULL OR a.sender_check_reason != 'draft')
      GROUP BY c.connection_id, c.person_id, c.label, c.account_label
      HAVING COUNT(*) >= ${SENDER_CHECK_HEALTH_MIN_MAILS}
        AND SUM(CASE WHEN a.sender_check = 'not checked'
          AND a.sender_check_reason IN ${sql.in(UNREADABLE_STAMP_REASONS)} THEN 1 ELSE 0 END) * 100
          > COUNT(*) * ${SENDER_CHECK_HEALTH_MIN_PERCENT}
      ORDER BY c.connection_id`;
    const failing: Array<UnreadableSenderCheckMailbox> = [];
    for (const row of candidates) {
      // Clear as soon as 3 newest mails carry readable stamps (passed, failed, or no DMARC/compauth).
      const recent = yield* sql<{ senderCheck: string; reason: string | null }>`SELECT
          sender_check AS "senderCheck", sender_check_reason AS reason
        FROM avalon_arrivals
        WHERE org_id = ${orgId} AND connection_id = ${row.connectionId}
          AND noticed_at > ${since} ${recentUpper}
          AND state != 'parked' AND class NOT IN ('gap', 'own')
          AND sender_check IS NOT NULL
          AND NOT (sender_check = 'not checked' AND sender_check_reason IS NULL)
          AND (sender_check_reason IS NULL OR sender_check_reason != 'draft')
        ORDER BY noticed_at DESC, arrival_id DESC LIMIT ${SENDER_CHECK_HEALTH_RECOVERY_PASSES}`;
      if (
        recent.length >= SENDER_CHECK_HEALTH_RECOVERY_PASSES &&
        recent.every((one) => !isUnreadableStamp(one.senderCheck, one.reason))
      )
        continue;
      failing.push({
        connectionId: row.connectionId,
        personId: row.personId,
        mailbox: mailboxName(row.label, row.accountLabel),
        unreadable: row.unreadable,
        total: row.total,
        since: row.since,
      });
    }
    return failing;
  },
);
