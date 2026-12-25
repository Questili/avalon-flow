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
import { isOrgPaused } from "../../lead/orgState.ts";
import type { BillSenderPlan } from "../../widgets/cardPlans.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone, startOfDay } from "../../work/recordRows.ts";
import { billReader } from "../billReader.ts";
import { orgOwner } from "../../work/toolNames.ts";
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
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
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
            AND created_at <= ${now} LIMIT 1`;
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
        seenCount: number;
        lastSeenAt: number;
        knownBiller: number;
        unconfirmed: number;
        automated: number;
      }>`SELECT s.address, s.seen_count AS "seenCount", s.last_seen_at AS "lastSeenAt",
        s.known_biller AS "knownBiller",
        (EXISTS (
          SELECT 1 FROM avalon_bill_sender_mail m
          JOIN avalon_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
            AND a.message_id = m.message_id
          WHERE m.org_id = s.org_id AND m.address = s.address AND a.sender_check = 'not checked'
        ) AND NOT EXISTS (
          SELECT 1 FROM avalon_bill_sender_mail m
          JOIN avalon_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
            AND a.message_id = m.message_id
          WHERE m.org_id = s.org_id AND m.address = s.address AND a.sender_check = 'passed'
        )) AS unconfirmed,
        EXISTS (
          SELECT 1 FROM avalon_bill_sender_mail m
          JOIN avalon_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
            AND a.message_id = m.message_id
          WHERE m.org_id = s.org_id AND m.address = s.address
            AND a.class IN ('automated', 'automated_file', 'automated_notice')
        ) AS automated
      FROM avalon_bill_senders s WHERE s.org_id = ${orgId} AND s.state = 'candidate' AND s.widget_id IS NULL
        AND s.created_at <= ${now}
      ORDER BY unconfirmed ASC, automated DESC, s.created_at ASC, s.address ASC`;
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
      for (const { address, seenCount, lastSeenAt, knownBiller, unconfirmed } of candidates) {
        const date = formatAvalonWhen(lastSeenAt, "date", {
          zone,
          locale: yield* textLocale(orgId),
        });
        const seen =
          seenCount === 1
            ? `Avalon Flow saw 1 mail from this address that looks like a bill, on ${date}.`
            : `Avalon Flow saw ${seenCount} mails from this address that look like bills, the newest on ${date}.`;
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
              "Bills from this exact address, and any Avalon Flow held from it in the last 30 days, become suggested expenses, flagged when the mail server couldn't confirm the sender.",
              "Nothing counts in Money until you keep it.",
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
