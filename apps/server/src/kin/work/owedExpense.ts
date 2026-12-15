import {
  KinChatError,
  type KinChoiceOutcome,
  type KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../shortHash.ts";
import { cutLine } from "../text.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { personNamed } from "../people/personNamed.ts";
import type { CardDraw, OwedExpensePlan, RepayPartnerPlan } from "../widgets/cardPlans.ts";
import { homeCurrency, recordingCurrency } from "./companyProfile.ts";
import type { KinRecords, Writer } from "./KinRecords.ts";
import { dayIn, formatMoney, parseAmount } from "./money.ts";
import { fundable, partnersOwed } from "./partnersOwed.ts";
import { endOfDay, ownerZone } from "./recordRows.ts";
import { listDef, presetList } from "./registers.ts";
import { FUNDED_BY, NO_ROOM_FOR_FUNDING, REIMBURSEMENT, REPAID_ON } from "./reimbursement.ts";
import { shortDay } from "./statements/bankKnown.ts";

/**
 * A company cost a partner paid personally, put to that partner alone on a card: their tap
 * records one kept, paid expense funded by them and owed back (`reimbursement.ts`). Only the
 * fields on the card are written; where the agent read them, such as their own mailbox, isn't.
 * `repay_partner` marks every expense owed to one partner repaid on one owner-level tap.
 */

const refuse = (message: string) => new KinChatError({ reason: "invalid_state", message });
const NOTHING_ASKED = "Nothing was put to anyone.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const personName = Effect.fnUntraced(function* (orgId: KinOrgId, personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row?.name;
});

/** The one owner-level person the turn is for: whose own mailbox it read, else its one asker. */
const payerOf = Effect.fnUntraced(function* (
  lead: { readonly orgId: KinOrgId; readonly wakeupId: string },
  draw: CardDraw,
) {
  const mailbox = yield* privateTo(lead);
  const one = mailbox ?? (draw.askers.length === 1 ? draw.askers[0] : undefined);
  if (one === undefined || !(yield* ownerLevel(lead.orgId, KinPersonId.make(one))))
    return undefined;
  return one;
});

export const owedExpenseLine = (plan: OwedExpensePlan) =>
  `${cutLine(plan.vendor, 80)}, ${formatMoney({ minor: plan.amountMinor, currency: plan.currency })} on ${shortDay(plan.day)}. Paid by ${plan.name}, the company owes this back.`;
export const OWED_EXPENSE_LABEL = "Record as owed to me";

export const drawOwedExpense = Effect.fn("KinOwedExpense.draw")(function* (
  lead: { readonly orgId: KinOrgId; readonly wakeupId: string },
  input: {
    readonly target: string;
    readonly amount?: string | undefined;
    readonly day?: string | undefined;
    readonly person?: string | undefined;
  },
  draw: CardDraw,
) {
  const orgId = lead.orgId;
  const payer = yield* payerOf(lead, draw);
  if (payer === undefined)
    return yield* refuse(
      `Only the owner or a co-owner who paid it says so, in their own chat with you. ${NOTHING_ASKED}`,
    );
  const name = (yield* personName(orgId, payer)) ?? "them";
  const said = input.person?.trim() ?? "me";
  if (said.toLowerCase() !== "me") {
    const found = yield* personNamed(orgId, said);
    if (found._tag !== "found" || found.item.id !== payer)
      return yield* refuse(
        `Only the person who paid confirms it, on a card in their own chat: pass person me for ${name}. ${NOTHING_ASKED}`,
      );
  }
  if (input.amount === undefined || input.day === undefined)
    return yield* refuse(`owed_expense takes target (the vendor), amount, day and person me.`);
  const vendor = input.target.trim();
  if (vendor === "") return yield* refuse(`owed_expense's target is the vendor's name.`);
  // No Expenses list yet is made at the tap, with Funded by; one without room for it can't take it.
  if ((yield* listDef(orgId, "expenses")) !== undefined && !(yield* fundable(orgId)))
    return yield* refuse(NO_ROOM_FOR_FUNDING);
  const parsed = parseAmount(input.amount, yield* recordingCurrency(orgId, { saved: true }));
  if ("error" in parsed) return yield* parsed.error;
  if (parsed.money.minor <= 0)
    return yield* refuse(`An amount owed back must be more than zero. ${NOTHING_ASKED}`);
  const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
  if (input.day > today)
    return yield* refuse(`It was paid on a day after today, ${today}. ${NOTHING_ASKED}`);
  return {
    kind: "owed_expense",
    personId: payer,
    name,
    vendor: cutLine(vendor, 120),
    amountMinor: parsed.money.minor,
    currency: parsed.money.currency,
    day: input.day,
    draw,
  } satisfies OwedExpensePlan;
});

/** The same charge, said again on another card, is the same expense. */
const owedOrigin = (plan: OwedExpensePlan) =>
  `owed:${plan.personId}:${sha256Hex(
    [plan.vendor.trim().toLowerCase(), plan.day, plan.amountMinor, plan.currency].join("\n"),
  ).slice(0, 24)}`;

/** The kept expense that already records this charge for its payer, if any. */
export const owedAlready = Effect.fn("KinOwedExpense.already")(function* (
  orgId: KinOrgId,
  plan: OwedExpensePlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ key: string }>`SELECT key FROM kin_records
    WHERE org_id = ${orgId} AND register_id = 'expenses' AND origin_key = ${owedOrigin(plan)}
      AND state <> 'dropped'`;
  return row?.key;
});

export const recordOwedExpense = Effect.fn("KinOwedExpense.record")(function* (
  orgId: KinOrgId,
  plan: OwedExpensePlan,
  writer: Writer,
  records: KinRecords["Service"],
) {
  const money = { minor: plan.amountMinor, currency: plan.currency };
  const funder = `person:${plan.personId}`;
  yield* presetList(orgId, "expenses", yield* Clock.currentTimeMillis);
  const { row, created } = yield* records.create(orgId, writer, {
    list: "expenses",
    originKey: owedOrigin(plan),
    title: `${cutLine(plan.vendor, 120)}, ${MONTHS[Number(plan.day.slice(5, 7)) - 1] ?? ""} ${plan.day.slice(0, 4)}`,
    owner: { _tag: "person", personId: KinPersonId.make(plan.personId) },
    state: "done",
    amount: money,
    dateAt: endOfDay(plan.day, yield* ownerZone(orgId)),
    dateAllDay: true,
    fields: { vendor: plan.vendor, paidBy: funder, [FUNDED_BY]: funder, [REIMBURSEMENT]: "owed" },
    confirmed: true,
  });
  if (!created)
    return {
      title: "Already recorded",
      text: `${row.key} already records ${plan.vendor}, ${formatMoney(money)} on ${shortDay(plan.day)}, so nothing new was recorded.`,
    } satisfies KinChoiceOutcome;
  return {
    title: "Recorded",
    text: `${row.key} is recorded: ${plan.vendor}, ${formatMoney(money)} on ${shortDay(plan.day)}. The company owes ${plan.name} ${formatMoney(money)} for it.`,
  } satisfies KinChoiceOutcome;
});

export const repayLine = (plan: RepayPartnerPlan) =>
  cutLine(
    `${plan.name} is owed ${plan.totals.map(formatMoney).join(" + ")} for ${plan.entries.map((one) => one.key).join(", ")}. This marks it all repaid on ${shortDay(plan.day)}.`,
    200,
  );
export const repayLabel = (plan: RepayPartnerPlan) => cutLine(`Mark ${plan.name} repaid`, 80);

export const drawRepayPartner = Effect.fn("KinOwedExpense.drawRepay")(function* (
  orgId: KinOrgId,
  target: string,
  draw: CardDraw,
) {
  const found = yield* personNamed(orgId, target);
  if (found._tag !== "found")
    return yield* refuse(`repay_partner's target is the partner's name. ${NOTHING_ASKED}`);
  const partner = (yield* partnersOwed(orgId, yield* homeCurrency(orgId))).find(
    (one) => one.personId === found.item.id,
  );
  if (partner === undefined || partner.entries.length === 0)
    return yield* refuse(`The company owes ${found.item.name} nothing. ${NOTHING_ASKED}`);
  if (partner.entries.length > 50)
    return yield* refuse(
      `${found.item.name} is owed for ${partner.entries.length} expenses, more than one card marks. Mark them repaid in Money. ${NOTHING_ASKED}`,
    );
  return {
    kind: "repay_partner",
    personId: found.item.id,
    name: found.item.name,
    day: dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)),
    totals: partner.owed.map((one) => ({ minor: one.minor, currency: one.currency })),
    entries: partner.entries.map((one) => ({ recordId: one.recordId, key: one.key, rev: one.rev })),
    draw,
  } satisfies RepayPartnerPlan;
});

export const markPartnerRepaid = Effect.fn("KinOwedExpense.markRepaid")(function* (
  orgId: KinOrgId,
  plan: RepayPartnerPlan,
  writer: Writer,
  records: KinRecords["Service"],
) {
  for (const one of plan.entries)
    yield* records.update(
      orgId,
      writer,
      one.key,
      { fields: { [REIMBURSEMENT]: "repaid", [REPAID_ON]: plan.day } },
      one.rev,
    );
  return {
    title: "Marked repaid",
    text: `${plan.name} is paid back ${plan.totals.map(formatMoney).join(" + ")}: ${plan.entries.map((one) => one.key).join(", ")} marked repaid on ${shortDay(plan.day)}.`,
  } satisfies KinChoiceOutcome;
});
