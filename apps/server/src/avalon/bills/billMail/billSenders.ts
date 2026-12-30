import type { AvalonBillSendersResult } from "@t3tools/contracts/avalonBillSenders";
import {
  AVALON_CHOICE_CARD_TTL_MS,
  AvalonChatError,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonRefreshObserver } from "../../chat/AvalonRefreshHub.ts";
import { normalizeAddress } from "../../connections/MailSignals.ts";
import { onlyOwnerLevel } from "../../work/mailSenderAccess.ts";
import { queueHeld } from "./billSenderArrivals.ts";

export const BILL_SENDERS_OWNER_ONLY = "Only an owner can manage billing senders.";
const changed = () =>
  new AvalonChatError({
    reason: "conflict",
    message: "This billing address has already changed.",
  });

type Decision = "approved" | "declined" | "removed";
export const decisionLabel = (state: Exclude<Decision, "removed">) =>
  state === "approved" ? "Read bills" : "Not a billing sender";
export const decisionLine = (state: Exclude<Decision, "removed">) =>
  state === "approved"
    ? "Reads this address's bills from now on"
    : "Never reads or asks about this address again";
export const decisionOutcome = (
  state: Exclude<Decision, "removed">,
  address: string,
): AvalonChoiceOutcome =>
  state === "approved"
    ? {
        title: "Billing sender approved",
        text: `Avalon Flow can suggest expenses from mail from ${address}.`,
      }
    : {
        title: "Billing sender declined",
        text: `Avalon Flow will not ask about ${address} again.`,
      };

export const list = Effect.fn("AvalonBillSenders.list")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const activeAfter = DateTime.formatIso(DateTime.makeUnsafe(now - AVALON_CHOICE_CARD_TTL_MS));
  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* onlyOwnerLevel(orgId, personId, BILL_SENDERS_OWNER_ONLY);
        const rows = yield* sql<
          Omit<AvalonBillSendersResult["rows"][number], "askedInChat"> & {
            readonly askedInChat: 0 | 1;
          }
        >`SELECT b.address, b.name, CASE b.state WHEN 'candidate' THEN 'waiting' ELSE b.state END AS state,
      b.seen_count AS "seenCount", b.first_seen_at AS "firstSeenAt", b.last_seen_at AS "lastSeenAt",
      b.decided_at AS "decidedAt", p.display_name AS "decidedBy",
      (b.state = 'candidate' AND w.widget_id IS NOT NULL AND w.closed_at IS NULL
        AND w.updated_at > ${activeAfter}) AS "askedInChat"
      FROM avalon_bill_senders b
      LEFT JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.decided_by_person_id
      LEFT JOIN avalon_widgets w ON w.org_id = b.org_id AND w.widget_id = b.widget_id
      WHERE b.org_id = ${orgId} AND b.state <> 'removed'
        AND (b.state <> 'candidate' OR b.seen_count > 0 OR b.widget_id IS NOT NULL)
      ORDER BY b.address`;
        return { rows: rows.map((row) => ({ ...row, askedInChat: row.askedInChat === 1 })) };
      }),
    )
    .pipe(NodeSqliteClient.readOnly);
});

const closeCard = Effect.fn("AvalonBillSenders.closeCard")(function* (
  orgId: AvalonOrgId,
  widgetId: string | null,
  state: Exclude<Decision, "removed">,
  address: string,
) {
  if (widgetId === null) return;
  const chat = yield* AvalonChatService;
  // Its ask ends as moot on its address; a card from before asks closes with the decision.
  yield* chat.mootAsks({ orgId, reason: { kind: "record", key: address, state } });
  yield* chat.closeReplaced({
    orgId,
    widgetId: AvalonWidgetId.make(widgetId),
    outcome: decisionOutcome(state, address),
  });
});

export const decide = Effect.fn("AvalonBillSenders.decide")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  value: string,
  state: Decision,
  tapped?: AvalonWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* onlyOwnerLevel(orgId, personId, BILL_SENDERS_OWNER_ONLY);
      const address = normalizeAddress(value);
      if (address === undefined) return yield* changed();
      const from = state === "removed" ? "approved" : "candidate";
      const [row] = yield* sql<{
        widgetId: string | null;
      }>`UPDATE avalon_bill_senders SET state = ${state},
      decided_by_person_id = ${personId}, decided_at = ${now}
      WHERE org_id = ${orgId} AND address = ${address} AND state = ${from}
        ${tapped === undefined ? sql`` : sql`AND widget_id = ${tapped}`}
      RETURNING widget_id AS "widgetId"`;
      if (row === undefined) return yield* changed();
      if (state === "approved") yield* queueHeld(orgId, address, now);
      if (tapped === undefined && state !== "removed")
        yield* closeCard(orgId, row.widgetId, state, address);
      yield* (yield* AvalonRefreshObserver).touch(orgId, "billSenders");
    }),
  );
});

export const add = Effect.fn("AvalonBillSenders.add")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  value: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* onlyOwnerLevel(orgId, personId, BILL_SENDERS_OWNER_ONLY);
      const address = normalizeAddress(value);
      if (address === undefined)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Enter a full email address for the billing sender.",
        });
      const [before] = yield* sql<{ state: string }>`SELECT state FROM avalon_bill_senders
        WHERE org_id = ${orgId} AND address = ${address}`;
      const [row] = yield* sql<{ widgetId: string | null }>`INSERT INTO avalon_bill_senders
        (org_id, address, state, decided_by_person_id, decided_at, created_at)
      VALUES (${orgId}, ${address}, 'approved', ${personId}, ${now}, ${now})
      ON CONFLICT (org_id, address) DO UPDATE SET state = 'approved',
        decided_by_person_id = excluded.decided_by_person_id, decided_at = excluded.decided_at
      WHERE avalon_bill_senders.state <> 'approved'
      RETURNING widget_id AS "widgetId"`;
      if (row === undefined) return;
      yield* closeCard(orgId, row.widgetId, "approved", address);
      const canReadHeld = yield* queueHeld(orgId, address, now);
      yield* (yield* AvalonRefreshObserver).touch(orgId, "billSenders");
      if (canReadHeld && before?.state === "declined")
        return { message: `Avalon Flow will read held bills from ${address}.` };
    }),
  );
});
