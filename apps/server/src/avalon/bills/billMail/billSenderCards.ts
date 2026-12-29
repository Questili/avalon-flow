import { textLocale } from "../../work/companyProfile.ts";
import { agentWorkLimits } from "../../agentWorkLimits.ts";
import * as AvalonBlocks from "../../blocks/AvalonBlocks.ts";
import { formatAvalonWhen, type AvalonOrgId, STORED_ID } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonRefreshObserver } from "../../chat/AvalonRefreshHub.ts";
import { chatShared } from "../../chat/sharing.ts";
import { ownsAgent } from "../../people/AvalonAccess.ts";
import type { AvalonBudget } from "../../lead/AvalonBudget.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import type { BillSenderPlan } from "../../widgets/cardPlans.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone, startOfDay } from "../../work/recordRows.ts";
import { billReader } from "../billReader.ts";
import { orgOwner } from "../../work/toolNames.ts";
import { checkHeld } from "./billSenderArrivals.ts";
import { decisionLabel, decisionLine } from "./billSenders.ts";
import { turnThreadSql } from "../../lead/turnThread.ts";

const DAILY_CARDS = 3;

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();

const domainRoot = (domain: string) => {
  const labels = domain.toLowerCase().split(".").filter(Boolean);
  if (labels.length <= 1) return (labels[0] ?? "").replaceAll("-", "");
  const last = labels.at(-1)!;
  const second = labels.at(-2)!;
  const twoPartTld =
    labels.length >= 3 &&
    last.length === 2 &&
    (second === "co" ||
      second === "com" ||
      second === "org" ||
      second === "net" ||
      second === "gov" ||
      second === "ac");
  return (twoPartTld ? labels.at(-3)! : second).replaceAll("-", "");
};

const containsDomain = (outer: string, inner: string) =>
  outer.startsWith(`${inner}.`) || outer.endsWith(`.${inner}`) || outer.includes(`.${inner}.`);

const editDistanceAtMost = (a: string, b: string, max: number) => {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + cost);
      next.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return false;
    prev = next;
  }
  return prev[b.length]! <= max;
};

const domainResembles = (candidate: string, approved: string) => {
  if (candidate === approved) return false;
  if (containsDomain(candidate, approved) || containsDomain(approved, candidate)) return true;
  const a = domainRoot(candidate);
  const b = domainRoot(approved);
  if (a.length >= 4 && a === b) return true;
  return (
    a.length >= 5 &&
    b.length >= 5 &&
    editDistanceAtMost(a, b, a.length >= 7 && b.length >= 7 ? 2 : 1)
  );
};

export const offer = Effect.fn("AvalonBillSenders.offerCards")(function* (
  orgId: AvalonOrgId,
  now: number,
  budget?: AvalonBudget["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  if (yield* isOrgPaused(orgId)) return;
  yield* checkHeld(orgId, now, budget);
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const zone = yield* ownerZone(orgId);
      const day = dayIn(now, zone);
      const limited = yield* agentWorkLimits;
      const postedToday = yield* sql<{ address: string }>`SELECT address FROM avalon_bill_senders
        WHERE org_id = ${orgId} AND card_day = ${day}`;
      const postedDomains = new Set(postedToday.map(({ address }) => domainOf(address)));
      const noteCapped = Effect.gen(function* () {
        const [waiting] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_bill_senders
          WHERE org_id = ${orgId} AND state = 'candidate' AND widget_id IS NULL
            AND seen_count > 0 AND created_at <= ${now} LIMIT 1`;
        if (waiting === undefined) return;
        const clockDayStart = startOfDay(dayIn(yield* Clock.currentTimeMillis, zone), zone);
        const [recorded] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_gate_hits
          WHERE org_id = ${orgId} AND rule = 'cap.bill_senders' AND at >= ${clockDayStart} LIMIT 1`;
        if (recorded !== undefined) return;
        yield* AvalonBlocks.record({
          rule: "cap.bill_senders",
          attempted: "bill_mail",
          place: "bills",
          orgId,
        });
      });
      const room = limited ? DAILY_CARDS - postedToday.length : -1;
      if (limited && room <= 0) {
        yield* noteCapped;
        return;
      }
      const waiting = yield* sql<{
        address: string;
        subject: string;
        receivedAt: number;
        knownBiller: number;
        unconfirmed: number;
      }>`SELECT s.address, m.card_subject AS subject, m.received_at AS "receivedAt",
        s.known_biller AS "knownBiller", a.sender_check IS NOT 'passed' AS unconfirmed
      FROM avalon_bill_senders s
      JOIN avalon_bill_sender_mail m ON m.org_id = s.org_id AND m.mail_key = (
        SELECT held.mail_key FROM avalon_bill_sender_mail held
        JOIN avalon_connections c ON c.org_id = held.org_id AND c.connection_id = held.connection_id
        WHERE held.org_id = s.org_id AND held.address = s.address AND held.card_subject IS NOT NULL
          AND c.person_id IS NULL AND c.state = 'active' AND c.removed_at IS NULL AND c.paused_at IS NULL
        ORDER BY held.received_at DESC, held.mail_key LIMIT 1
      )
      LEFT JOIN avalon_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
        AND a.message_id = m.message_id
      WHERE s.org_id = ${orgId} AND s.state = 'candidate' AND s.widget_id IS NULL
        AND s.created_at <= ${now} AND s.seen_count > 0
      ORDER BY unconfirmed ASC, (a.class IN ('automated', 'automated_file', 'automated_notice')) DESC,
        s.created_at ASC, s.address ASC`;
      const candidates: Array<(typeof waiting)[number]> = [];
      let capped = false;
      for (const candidate of waiting) {
        if (limited && candidates.length >= room) {
          capped = true;
          break;
        }
        const domain = domainOf(candidate.address);
        if (postedDomains.has(domain)) {
          capped = true;
          continue;
        }
        postedDomains.add(domain);
        candidates.push(candidate);
      }
      if (candidates.length === 0) {
        if (capped) yield* noteCapped;
        return;
      }
      if (yield* isOrgPaused(orgId)) return;
      const reader = yield* billReader(orgId);
      const ownerId = yield* orgOwner(orgId);
      if (reader === undefined || ownerId === null || !ownsAgent(reader, ownerId)) return;
      const chatId = reader.ownerChatId;
      if (yield* chatShared(sql, { orgId, chatId })) return;
      const [thread] = yield* sql<{ threadId: string }>`SELECT
        ${turnThreadSql(sql, "l", sql`l.owner_chat_id`)} AS "threadId"
      FROM avalon_leads l JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${reader.agentId} AND l.thread_id IS NOT NULL
        AND c.kind = 'direct' AND c.archived_at IS NULL
        AND c.direct_key = ${`${reader.ownerPersonId}:${reader.agentId}`}`;
      if (thread === undefined) return;
      const approvedSenders = (yield* sql<{
        address: string;
      }>`SELECT address FROM avalon_bill_senders
        WHERE org_id = ${orgId} AND state = 'approved' ORDER BY address`).map((row) => row.address);
      for (const { address, subject, receivedAt, knownBiller, unconfirmed } of candidates) {
        const date = formatAvalonWhen(receivedAt, "date", {
          zone,
          locale: yield* textLocale(orgId),
        });
        const seen =
          subject === "" ? `Mail with no subject, ${date}.` : `Subject “${subject}”, ${date}.`;
        const resembling = approvedSenders.find((one) =>
          domainResembles(domainOf(address), domainOf(one)),
        );
        const question = `Read bills from ${address}?`;
        const plans = (["approved", "declined"] as const).map(
          (state) =>
            ({
              kind: "bill_sender",
              address,
              state,
            }) satisfies BillSenderPlan,
        );
        // Avalon's own card, to the owner level: it wakes no agent, and a decision made in Settings
        // ends it (`billSenders.ts` moots it by its address).
        const widget = yield* chat.openHostAsk({
          source: "host",
          orgId,
          agentId: reader.agentId,
          to: { level: "owner" },
          about: [address],
          clientId: `${STORED_ID.billSender}${address}`,
          render: () => {
            const title = question.length <= 240 ? question : "Read bills from this address?";
            const detail = [
              ...(question.length <= 240 ? [] : [address]),
              seen,
              ...(unconfirmed === 1 ? ["Sender not confirmed by the mail server."] : []),
              ...(resembling === undefined
                ? []
                : [`This is NOT your approved billing address ${resembling}.`]),
              ...(knownBiller === 1 ? ["Avalon Flow filed a bill from this sender before."] : []),
              "Approval lets Avalon Flow suggest expenses from this address, including mail held for up to 30 days.",
              "Only expenses you keep count in Money.",
            ].join(" ");
            return {
              question: title,
              detail,
              blocks: {
                v: 1,
                show: [{ type: "text", text: detail, fallback: title }],
                ask: [],
                buttons: plans.map((plan, index) => ({
                  id: `option-${index + 1}`,
                  label: decisionLabel(plan.state),
                  does: "answer" as const,
                })),
              },
              options: [
                { label: decisionLabel("approved"), kind: "yes" as const },
                // It lasts, so No beside it only dismisses this card.
                { label: decisionLabel("declined"), refusal: "lasting" as const },
              ],
              plans: plans.map((plan) => ({
                plan,
                label: decisionLabel(plan.state),
                line: decisionLine(plan.state),
              })),
            };
          },
        });
        yield* sql`UPDATE avalon_bill_senders SET widget_id = ${widget.widgetId}, card_day = ${day}
        WHERE org_id = ${orgId} AND address = ${address}`;
      }
      if (capped) yield* noteCapped;
      yield* (yield* AvalonRefreshObserver).touch(orgId, "billSenders");
    }),
  );
});
