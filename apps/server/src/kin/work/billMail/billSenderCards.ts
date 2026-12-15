import { agentWorkLimits } from "../../agentWorkLimits.ts";
import * as KinBlocks from "../../blocks/KinBlocks.ts";
import { formatKinWhen, KIN_TEXT_LOCALE, type KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { KinRefreshObserver } from "../../chat/KinRefreshHub.ts";
import { chatShared } from "../../chat/sharing.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { isOwnerHimself } from "../../people/KinAccess.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import type { BillSenderPlan } from "../../widgets/cardPlans.ts";
import { dayIn } from "../money.ts";
import { ownerZone, startOfDay } from "../recordRows.ts";
import { billReader } from "../billReader.ts";
import { orgOwner } from "../toolNames.ts";
import { decisionLabel } from "./billSenders.ts";
import { turnThreadSql } from "../../lead/turnThread.ts";

const DAILY_CARDS = 3;

export const offer = Effect.fn("KinBillSenders.offerCards")(function* (
  orgId: KinOrgId,
  now: number,
  moneyOn?: boolean,
) {
  if (!(moneyOn ?? (yield* sectionOnFor(orgId, "money")))) return;
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* KinChatService;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const zone = yield* ownerZone(orgId);
      const day = dayIn(now, zone);
      const limited = yield* agentWorkLimits;
      const [posted] = limited
        ? yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM kin_bill_senders
      WHERE org_id = ${orgId} AND card_day = ${day}`
        : [];
      const noteCapped = Effect.gen(function* () {
        const [waiting] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_bill_senders
          WHERE org_id = ${orgId} AND state = 'candidate' AND widget_id IS NULL
            AND created_at <= ${now} LIMIT 1`;
        if (waiting === undefined) return;
        const clockDayStart = startOfDay(dayIn(yield* Clock.currentTimeMillis, zone), zone);
        const [recorded] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_gate_hits
          WHERE org_id = ${orgId} AND rule = 'cap.bill_senders' AND at >= ${clockDayStart} LIMIT 1`;
        if (recorded !== undefined) return;
        yield* KinBlocks.record({
          rule: "cap.bill_senders",
          attempted: "bill_mail",
          place: "bills",
          orgId,
        });
      });
      const room = limited ? DAILY_CARDS - (posted?.count ?? 0) : -1;
      if (limited && room <= 0) {
        yield* noteCapped;
        return;
      }
      const candidates = yield* sql<{
        address: string;
        seenCount: number;
        lastSeenAt: number;
        knownBiller: number;
        unconfirmed: number;
      }>`SELECT s.address, s.seen_count AS "seenCount", s.last_seen_at AS "lastSeenAt",
        s.known_biller AS "knownBiller",
        (EXISTS (
          SELECT 1 FROM kin_bill_sender_mail m
          JOIN kin_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
            AND a.message_id = m.message_id
          WHERE m.org_id = s.org_id AND m.address = s.address AND a.sender_check = 'not checked'
        ) AND NOT EXISTS (
          SELECT 1 FROM kin_bill_sender_mail m
          JOIN kin_arrivals a ON a.org_id = m.org_id AND a.connection_id = m.connection_id
            AND a.message_id = m.message_id
          WHERE m.org_id = s.org_id AND m.address = s.address AND a.sender_check = 'passed'
        )) AS unconfirmed
      FROM kin_bill_senders s WHERE s.org_id = ${orgId} AND s.state = 'candidate' AND s.widget_id IS NULL
        AND s.created_at <= ${now}
      ORDER BY s.created_at, s.address LIMIT ${room}`;
      if (candidates.length === 0 || (yield* isOrgPaused(orgId))) return;
      const reader = yield* billReader(orgId);
      const ownerId = yield* orgOwner(orgId);
      if (
        reader === undefined ||
        ownerId === null ||
        !isOwnerHimself({ personId: ownerId }, reader.ownerPersonId)
      )
        return;
      const chatId = reader.ownerChatId;
      if (yield* chatShared(sql, { orgId, chatId })) return;
      const [thread] = yield* sql<{ threadId: string }>`SELECT
        ${turnThreadSql(sql, "l", sql`l.owner_chat_id`)} AS "threadId"
      FROM kin_leads l JOIN kin_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${reader.agentId} AND l.thread_id IS NOT NULL
        AND c.kind = 'direct' AND c.archived_at IS NULL
        AND c.direct_key = ${`${reader.ownerPersonId}:${reader.agentId}`}`;
      if (thread === undefined) return;
      for (const { address, seenCount, lastSeenAt, knownBiller, unconfirmed } of candidates) {
        const date = formatKinWhen(lastSeenAt, "date", { zone, locale: KIN_TEXT_LOCALE });
        const seen =
          seenCount === 1
            ? `Avalon Flow saw 1 mail from this address that looks like a bill, on ${date}.`
            : `Avalon Flow saw ${seenCount} mails from this address that look like bills, the newest on ${date}.`;
        const question = `Read bills from ${address}?`;
        const plans = (["approved", "declined"] as const).map(
          (state) =>
            ({
              kind: "bill_sender",
              address,
              state,
            }) satisfies BillSenderPlan,
        );
        // Kin's own card, to the owner level: it wakes no agent, and a decision made in Settings
        // ends it (`billSenders.ts` moots it by its address).
        const widget = yield* chat.openHostAsk({
          source: "host",
          orgId,
          agentId: reader.agentId,
          to: { level: "owner" },
          about: [address],
          clientId: `kin-bill-sender:${address}`,
          render: () => {
            const title = question.length <= 240 ? question : "Read bills from this address?";
            const detail = [
              ...(question.length <= 240 ? [] : [address]),
              seen,
              ...(unconfirmed === 1 ? ["Sender not confirmed by the mail server."] : []),
              ...(knownBiller === 1 ? ["Avalon Flow filed a bill from this sender before."] : []),
              "Approving lets mail from this exact address become suggested expenses, flagging any whose sender the mail server couldn't confirm.",
              "Approving also reads the mail Avalon Flow held from it in the last 30 days.",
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
              options: plans.map((plan) => ({ label: decisionLabel(plan.state), kind: undefined })),
              plans: plans.map((plan) => ({
                plan,
                label: decisionLabel(plan.state),
                line: `${decisionLabel(plan.state)} · ${address}`,
              })),
            };
          },
        });
        yield* sql`UPDATE kin_bill_senders SET widget_id = ${widget.widgetId}, card_day = ${day}
        WHERE org_id = ${orgId} AND address = ${address}`;
      }
      if (limited && candidates.length === room) yield* noteCapped;
      yield* (yield* KinRefreshObserver).touch(orgId, "billSenders");
    }),
  );
});
