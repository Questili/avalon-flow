import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dayIn } from "../../work/money.ts";
import { cappedRows } from "./capped.ts";
import { agentOrOwner, iso, type SenseContext, type SensedFact } from "./shared.ts";

const SHOWN_MS = 14 * 86_400_000;

/** Mail from a bill sender that was not read as a bill, told once for each sender and day. */
export const skippedBillSenses = Effect.fn("AvalonPulse.skippedBillSenses")(function* (
  ctx: SenseContext,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, at, zone } = ctx;
  const facts: Array<SensedFact> = [];
  const mails = yield* cappedRows<{
    address: string;
    reason: string;
    receivedAt: number | null;
    doneAt: number;
  }>(
    ctx,
    facts,
    { sense: "bill_mail_skipped", plural: "mails not read as bills" },
    sql`SELECT address, reason, received_at AS "receivedAt", done_at AS "doneAt"
    FROM avalon_bill_mail
    WHERE org_id = ${orgId} AND state = 'skipped'
      AND reason IN ('sender_failed', 'unverified', 'no_parts')
      AND done_at BETWEEN ${at - SHOWN_MS} AND ${at}
    ORDER BY done_at DESC, connection_id, message_id`,
  );
  const groups = Map.groupBy(
    mails,
    (mail) => `bill_mail_skipped:${mail.address}:${dayIn(mail.doneAt, zone)}`,
  );
  for (const [key, group] of groups) {
    const newest = group[0]!;
    const one = group.length === 1;
    const when = formatAvalonWhen(newest.receivedAt ?? newest.doneAt, "day", {
      zone,
      locale: AVALON_TEXT_LOCALE,
    });
    const has = (reason: string) => group.some((mail) => mail.reason === reason);
    const why = has("sender_failed")
      ? `the mail server said the sender check failed, so ${one ? "it" : "they"} may be forged. Confirm directly with the biller before adding any expense by hand.`
      : has("no_parts")
        ? `none of ${one ? "its" : "their"} files could be read. Open the mail to check it, or add the bill by hand.`
        : `${one ? "its" : "their"} sender headers or message id didn't match. Open the mail to check it, or add the bill by hand.`;
    facts.push({
      sense: "bill_mail_skipped",
      family: "money",
      key,
      subject: { kind: "mailbox", key: newest.address, title: newest.address },
      scope: {},
      since: iso(group.at(-1)!.doneAt),
      consequence: `${one ? "1 mail" : `${group.length} mails`} from ${newest.address} (${when}) ${one ? "wasn't" : "weren't"} read as a bill: ${why}`,
      actor: agentOrOwner(ctx.chief),
      sensitive: true,
      wake: "brief",
    });
  }
  return facts;
});
