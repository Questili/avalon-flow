import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { DAY_MS } from "../durations.ts";
import { capText } from "../text.ts";

/**
 * Per connected company mailbox, flag when at least 10 inbound mails in 7 days arrived and more
 * than 80% read "not checked", unless the 3 newest mails already pass again.
 */
const SENDER_CHECK_HEALTH_WINDOW_MS = 7 * DAY_MS;
const SENDER_CHECK_HEALTH_MIN_MAILS = 10;
const SENDER_CHECK_HEALTH_MIN_PERCENT = 80;
const SENDER_CHECK_HEALTH_RECOVERY_PASSES = 3;

export type UnreadableSenderCheckMailbox = {
  readonly connectionId: string;
  readonly mailbox: string;
  readonly notChecked: number;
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
  `${row.mailbox}: Avalon Flow couldn't read the mail server's sender check on ${row.notChecked} of ${row.total} mails this week. Bank mail and bills from it wait for you to confirm them.`;

export const unreadableSenderCheckMailboxes = Effect.fn("KinArrivals.unreadableSenderChecks")(
  function* (orgId: KinOrgId, now: number, options?: { readonly until?: number }) {
    const sql = yield* SqlClient.SqlClient;
    const since = now - SENDER_CHECK_HEALTH_WINDOW_MS;
    const upper = options?.until === undefined ? sql`` : sql`AND a.noticed_at <= ${options.until}`;
    const recentUpper =
      options?.until === undefined ? sql`` : sql`AND noticed_at <= ${options.until}`;
    const candidates = yield* sql<{
      connectionId: string;
      label: string;
      accountLabel: string | null;
      total: number;
      notChecked: number;
      since: number;
    }>`SELECT c.connection_id AS "connectionId", c.label, c.account_label AS "accountLabel",
        COUNT(*) AS total,
        SUM(CASE WHEN a.sender_check = 'not checked' THEN 1 ELSE 0 END) AS "notChecked",
        MIN(CASE WHEN a.sender_check = 'not checked' THEN a.noticed_at END) AS since
      FROM kin_connections c
      JOIN kin_arrivals a ON a.org_id = c.org_id AND a.connection_id = c.connection_id
      WHERE c.org_id = ${orgId} AND c.preset IN ${sql.in(MAIL_PRESETS)}
        AND c.removed_at IS NULL AND c.person_id IS NULL
        AND a.noticed_at > ${since} ${upper}
        AND a.state != 'parked' AND a.class NOT IN ('gap', 'own')
        AND a.sender_check IS NOT NULL
      GROUP BY c.connection_id, c.label, c.account_label
      HAVING COUNT(*) >= ${SENDER_CHECK_HEALTH_MIN_MAILS}
        AND SUM(CASE WHEN a.sender_check = 'not checked' THEN 1 ELSE 0 END) * 100
          > COUNT(*) * ${SENDER_CHECK_HEALTH_MIN_PERCENT}
      ORDER BY c.connection_id`;
    const failing: Array<UnreadableSenderCheckMailbox> = [];
    for (const row of candidates) {
      // Clear as soon as mail starts passing again without waiting a full week for old rows to age out.
      const recent = yield* sql<{ senderCheck: string }>`SELECT sender_check AS "senderCheck"
        FROM kin_arrivals
        WHERE org_id = ${orgId} AND connection_id = ${row.connectionId}
          AND noticed_at > ${since} ${recentUpper}
          AND state != 'parked' AND class NOT IN ('gap', 'own')
          AND sender_check IS NOT NULL
        ORDER BY noticed_at DESC, arrival_id DESC LIMIT ${SENDER_CHECK_HEALTH_RECOVERY_PASSES}`;
      if (
        recent.length >= SENDER_CHECK_HEALTH_RECOVERY_PASSES &&
        recent.every((one) => one.senderCheck === "passed")
      )
        continue;
      failing.push({
        connectionId: row.connectionId,
        mailbox: mailboxName(row.label, row.accountLabel),
        notChecked: row.notChecked,
        total: row.total,
        since: row.since,
      });
    }
    return failing;
  },
);
