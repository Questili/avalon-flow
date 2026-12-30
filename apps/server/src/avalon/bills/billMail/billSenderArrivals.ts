import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { arrivalIdOf, mailKeyOf } from "../../arrivals/ArrivalStore.ts";
import { AvalonRefreshObserver } from "../../chat/AvalonRefreshHub.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { guardMailFile, guardMailText } from "../../connections/mailSecretGuard.ts";
import type { MailArrival } from "../../connections/MailProvider.ts";
import { billingHint, billingSenderOf } from "../../connections/MailSignals.ts";
import { DAY_MS, MINUTE_MS } from "../../durations.ts";
import type { AvalonBudget } from "../../lead/AvalonBudget.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { cutLine } from "../../text.ts";
import { makeBillCandidateReader } from "./readBillCandidate.ts";

const HOLD_MS = 30 * DAY_MS;

/** The change feed has already checked that the mailbox is active and belongs to the company. */
export const billsOnMail = Effect.fn("AvalonBillSenders.onMail")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly connectionId: string;
  readonly mail: MailArrival;
  readonly now: number;
  readonly candidateAllowed?: boolean;
}) {
  const { orgId, connectionId, mail, now } = input;
  const sender = billingSenderOf(mail);
  if (sender === undefined) return;
  const { address } = sender;
  const sql = yield* SqlClient.SqlClient;
  const mailbox = yield* sql`SELECT 1 FROM avalon_connections WHERE org_id = ${orgId}
    AND connection_id = ${connectionId} AND person_id IS NULL AND state = 'active'
    AND removed_at IS NULL AND paused_at IS NULL`;
  if (mailbox.length === 0) return;
  const [approved] = yield* sql`SELECT 1 FROM avalon_bill_senders
    WHERE org_id = ${orgId} AND address = ${address} AND state = 'approved'`;
  if (approved !== undefined) {
    yield* sql`INSERT INTO avalon_bill_mail
        (org_id, connection_id, message_id, thread_id, address, received_at, state, next_at, queued_at)
      VALUES (${orgId}, ${connectionId}, ${mail.messageId}, ${mail.threadId}, ${address},
        ${mail.receivedAt}, 'waiting', ${now}, ${now})
      ON CONFLICT (org_id, connection_id, message_id) DO NOTHING`;
    return;
  }
  if (input.candidateAllowed === false) return;
  const hint = billingHint(mail);
  if (hint === undefined || (!hint.billSubject && mail.hasBillFile !== true)) return;
  const [local, domain] = address.split("@");
  const pieces = local!.split("+");
  // An existing address never vouches for a plus variant, including a tag appended to a tag.
  const otherAddresses = pieces
    .slice(0, -1)
    .map((_, index) => `${pieces.slice(0, index + 1).join("+")}@${domain}`);
  const known = yield* sql<{ address: string; state: string }>`SELECT address, state
    FROM avalon_bill_senders WHERE org_id = ${orgId} AND address IN ${sql.in([address, ...otherAddresses])}`;
  if (known.some((row) => row.address !== address || row.state !== "candidate")) return;
  const key =
    mailKeyOf(orgId, address, mail.internetId) ?? arrivalIdOf(orgId, connectionId, mail.messageId);
  const displayName = mail.from?.split("<", 1)[0]?.trim().replace(/^"|"$/g, "").slice(0, 160);
  const name =
    displayName === undefined || displayName.toLowerCase() === address ? null : displayName || null;
  yield* sql`INSERT INTO avalon_bill_senders (org_id, address, name, state, created_at)
    VALUES (${orgId}, ${address}, ${name}, 'candidate', ${now})
    ON CONFLICT (org_id, address) DO NOTHING`;
  yield* sql`INSERT INTO avalon_bill_sender_mail
      (org_id, mail_key, address, connection_id, message_id, thread_id, received_at)
    VALUES (${orgId}, ${key}, ${address}, ${connectionId}, ${mail.messageId}, ${mail.threadId},
      ${mail.receivedAt}) ON CONFLICT (org_id, mail_key) DO NOTHING`;
});

export const checkHeld = Effect.fn("AvalonBillSenders.checkHeld")(function* (
  orgId: AvalonOrgId,
  now: number,
  budget?: AvalonBudget["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<{
    key: string;
    address: string;
    connectionId: string;
    messageId: string;
    receivedAt: number;
    checkAfter: number;
  }>`SELECT m.mail_key AS key, m.address, m.connection_id AS "connectionId",
      m.message_id AS "messageId", m.received_at AS "receivedAt", m.check_after AS "checkAfter"
    FROM avalon_bill_sender_mail m
    JOIN avalon_bill_senders s ON s.org_id = m.org_id AND s.address = m.address
    JOIN avalon_connections c ON c.org_id = m.org_id AND c.connection_id = m.connection_id
    WHERE m.org_id = ${orgId} AND m.verdict IS NULL AND m.check_after <= ${now}
      AND m.received_at >= ${now - HOLD_MS}
      AND s.state = 'candidate' AND s.widget_id IS NULL AND s.created_at <= ${now}
      AND c.person_id IS NULL AND c.state = 'active' AND c.removed_at IS NULL AND c.paused_at IS NULL
    ORDER BY m.check_after, m.received_at DESC, m.mail_key LIMIT 6`;
  if (due.length === 0) return;
  const connections = yield* AvalonConnections;
  const read = yield* makeBillCandidateReader;
  let held = false;
  yield* Effect.forEach(
    due,
    Effect.fnUntraced(function* (row) {
      if (yield* isOrgPaused(orgId)) return;
      if (held || (budget !== undefined && !(yield* budget.admit(orgId, "P2")).allowed)) {
        held = true;
        return;
      }
      const { key, address, connectionId, messageId, receivedAt, checkAfter } = row;
      const pending = sql`org_id = ${orgId} AND mail_key = ${key} AND verdict IS NULL`;
      // A failed mailbox or model call leaves the claim to expire. No guess is stored.
      const retry = now + 5 * MINUTE_MS;
      const claim = yield* sql`UPDATE avalon_bill_sender_mail SET check_after = ${retry}
        WHERE ${pending} AND check_after <= ${now} AND EXISTS (
          SELECT 1 FROM avalon_bill_senders WHERE org_id = ${orgId} AND address = ${address}
            AND state = 'candidate' AND widget_id IS NULL
        ) RETURNING mail_key`;
      if (claim.length === 0) return;
      const message = yield* connections
        .billMessage(orgId, connectionId, messageId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (message === undefined) return;
      const claimed = sql`${pending} AND check_after = ${retry}`;
      const skip = sql`UPDATE avalon_bill_sender_mail SET verdict = 'other' WHERE ${claimed}`.pipe(
        Effect.asVoid,
      );
      if (
        message === null ||
        message.body === null ||
        message.providerMessageId !== messageId ||
        (mailKeyOf(orgId, address, message.messageId) ??
          arrivalIdOf(orgId, connectionId, messageId)) !== key
      )
        return yield* skip;
      const hint = message.automation && billingHint({ ...message, ...message.automation });
      if (hint?.address !== address) return yield* skip;
      const mail = guardMailText(message.subject, message.body.text);
      if (mail.withheld) return yield* skip;
      const verdict = yield* read({
        subject: mail.subject,
        text: mail.text,
        files: message.body.attachments.map((file) => guardMailFile(file).name),
      });
      if (verdict === undefined) {
        // Waiting as long again as the mail is old doubles each gap, up to a day.
        if (checkAfter > 0)
          yield* sql`UPDATE avalon_bill_sender_mail
            SET check_after = ${Math.max(retry, now + Math.min(now - receivedAt, DAY_MS))}
            WHERE ${claimed}`;
        return;
      }
      const ask = verdict === "bill" || (verdict === "unsure" && hint.billSubject);
      const subject = ask
        ? cutLine(
            mail.subject.replace(/[\p{Bidi_Control}\p{Cc}]/gu, " ").replace(/[“”]/gu, "’"),
            80,
          )
        : null;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const saved =
            yield* sql`UPDATE avalon_bill_sender_mail SET verdict = ${verdict}, card_subject = ${subject}
              WHERE ${claimed} RETURNING mail_key`;
          if (saved.length === 0 || !ask) return;
          yield* sql`UPDATE avalon_bill_senders SET seen_count = seen_count + 1,
            first_seen_at = MIN(COALESCE(first_seen_at, ${receivedAt}), ${receivedAt}),
            last_seen_at = MAX(COALESCE(last_seen_at, ${receivedAt}), ${receivedAt})
            WHERE org_id = ${orgId} AND address = ${address} AND state = 'candidate'`;
          yield* (yield* AvalonRefreshObserver).touch(orgId, "billSenders");
        }),
      );
    }),
    { concurrency: 1, discard: true },
  );
});

export const pruneHeldBillMail = Effect.fn("AvalonBillSenders.pruneHeld")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM avalon_bill_sender_mail WHERE received_at < ${now - HOLD_MS}`;
});

export const queueHeld = Effect.fn("AvalonBillSenders.queueHeld")(function* (
  orgId: AvalonOrgId,
  address: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_bill_mail
      (org_id, connection_id, message_id, thread_id, address, received_at, state, next_at, queued_at)
    SELECT org_id, connection_id, message_id, thread_id, address, received_at, 'waiting', ${now}, ${now}
    FROM avalon_bill_sender_mail WHERE org_id = ${orgId} AND address = ${address}
      AND verdict IS NOT 'other' AND received_at >= ${now - HOLD_MS}
    ORDER BY received_at, mail_key
    ON CONFLICT (org_id, connection_id, message_id) DO NOTHING`;
  return true;
});
