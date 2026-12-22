import {
  type AvalonAskBlock,
  AvalonChatError,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { cutLine } from "../../text.ts";
import { retell } from "../../pulse/AvalonPulse.ts";
import type { BillPaidPlan, BillPlan, CardDraw } from "../../widgets/cardPlans.ts";
import { dayText } from "../../gendocs/receiptProposals.ts";
import { homeCurrency } from "../companyProfile.ts";
import type { AvalonRecords, Writer } from "../AvalonRecords.ts";
import { fieldText, parseFields } from "../lists.ts";
import { dayIn, formatMoney } from "../money.ts";
import { byKey, endOfDay, isSuggestion, ownerZone } from "../recordRows.ts";
import { shortDay } from "./bankKnown.ts";
import { bankStates, findBankList } from "./bankList.ts";
import { keyRow } from "./creditPayment.ts";
import { billMatch, billPaidFactKey, MARKED_BILL_PAID } from "./debitBill.ts";

const refuse = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const dueText = (day: string | null) => (day === null ? "No date" : shortDay(day));
const amount = (plan: Pick<BillPlan, "amountMinor" | "currency">) =>
  formatMoney({ minor: plan.amountMinor, currency: plan.currency });
const paidAmount = (plan: Pick<BillPaidPlan, "amountMinor" | "currency">) =>
  plan.amountMinor === null
    ? "No amount"
    : formatMoney({ minor: plan.amountMinor, currency: plan.currency });
const lineVendor = (vendor: string) => cutLine(vendor, 112);

export const hasBankDebit = (
  plan: BillPaidPlan,
): plan is BillPaidPlan & {
  readonly recordId: string;
  readonly key: string;
  readonly rev: number;
} => plan.recordId !== undefined && plan.key !== undefined && plan.rev !== undefined;

export const drawBill = Effect.fn("AvalonBillCard.draw")(function* (
  orgId: AvalonOrgId,
  target: string,
  draw: CardDraw,
) {
  const key = target.trim().toUpperCase();
  const bill = yield* byKey(orgId, key);
  if (
    bill === undefined ||
    bill.registerId !== "expenses" ||
    bill.state !== "open" ||
    bill.confirmed !== 0 ||
    bill.amountMinor === null
  )
    return yield* refuse(
      `${key} isn't a suggested bill to pay: record_bill's target is an Expenses entry an agent suggested, in To pay with an amount.`,
    );
  const due = bill.dueAt ?? bill.dateAt;
  return {
    kind: "record_bill",
    recordId: bill.recordId,
    key: bill.key,
    rev: bill.rev,
    vendor: fieldText(parseFields(bill.fieldsJson), "vendor") ?? bill.title,
    amountMinor: bill.amountMinor,
    currency: bill.currency ?? (yield* homeCurrency(orgId)),
    dueDay: due === null ? null : dayIn(due, yield* ownerZone(orgId)),
    draw,
  } satisfies BillPlan;
});

export const recordBillLabel = "Record this bill";
export const recordBillLine = (plan: BillPlan) =>
  `${lineVendor(plan.vendor)}, ${amount(plan)}, due ${dueText(plan.dueDay)}`;

/** Why a bill card's tap records nothing now, as its card says it; undefined while it can. */
export const billNotRecorded = Effect.fn("AvalonBillCard.notRecorded")(function* (
  orgId: AvalonOrgId,
  plan: BillPlan,
  records: AvalonRecords["Service"],
) {
  const row = yield* records.get(orgId, plan.key);
  if (
    row === undefined ||
    row.recordId !== plan.recordId ||
    row.rev !== plan.rev ||
    row.confirmed !== 0 ||
    row.state !== "open"
  ) {
    const changed = `${plan.key} changed since this card was made, so nothing was recorded.`;
    const text =
      row === undefined || row.recordId !== plan.recordId
        ? `${plan.key} isn't there any more, so nothing was recorded.`
        : row.state === "dropped"
          ? `${plan.key} is void, so nothing was recorded.`
          : row.confirmed !== 0
            ? `${plan.key} is already recorded.`
            : row.state === "open"
              ? `${changed} It is in Money's suggestions.`
              : changed;
    return { title: "Not recorded", text } satisfies AvalonChoiceOutcome;
  }
  return undefined;
});

export const recordBill = Effect.fn("AvalonBillCard.record")(function* (
  orgId: AvalonOrgId,
  plan: BillPlan,
  writer: Writer,
  records: AvalonRecords["Service"],
) {
  const notRecorded = yield* billNotRecorded(orgId, plan, records);
  if (notRecorded !== undefined) return notRecorded;
  const kept = yield* records.update(orgId, writer, plan.key, { confirmed: true }, plan.rev);
  if (kept.confirmed !== 1 || kept.rev === plan.rev)
    return yield* refuse(
      `${plan.key} wasn't recorded, so nothing changed. It is still in Money's suggestions; the owner or a co-owner can keep it there.`,
    );
  return {
    title: "Recorded",
    text: `${plan.key} is recorded: ${amount(plan)} to ${lineVendor(plan.vendor)}, due ${dueText(plan.dueDay)}. It counts in To pay.`,
  } satisfies AvalonChoiceOutcome;
});

export const drawBillPaid = Effect.fn("AvalonBillCard.drawPaid")(function* (
  orgId: AvalonOrgId,
  input: { readonly target: string; readonly day?: string },
  draw: CardDraw,
) {
  const key = input.target.trim().toUpperCase();
  const def = yield* findBankList(orgId);
  const bank = def === undefined ? undefined : yield* keyRow(orgId, key);
  if (bank !== undefined && def !== undefined && bank.registerId === def.id) {
    if (input.day !== undefined)
      return yield* refuse(
        "A bank debit carries its own date; leave day out when targeting a bank debit. Nothing was asked.",
      );
    const match = yield* billMatch(orgId, bank.recordId);
    if (match === undefined)
      return yield* refuse(`${bank.key} does not match one bill to pay. Nothing was asked.`);
    return {
      kind: "mark_bill_paid",
      recordId: match.debit.recordId,
      key: match.debit.key,
      rev: match.debit.rev,
      amountMinor: match.debit.amountMinor,
      currency: match.debit.currency,
      day: match.debit.date,
      bill: {
        recordId: match.bill.recordId,
        key: match.bill.key,
        rev: match.bill.rev,
        vendor: match.bill.vendor ?? match.bill.title,
      },
      draw,
    } satisfies BillPaidPlan;
  }

  const bill = yield* byKey(orgId, key);
  if (bill === undefined || bill.registerId !== "expenses")
    return yield* refuse(
      "mark_bill_paid's target is an open Expenses bill (such as EXP-4) or a matching Bank transactions debit (such as BNK-4).",
    );
  if (isSuggestion(bill))
    return yield* refuse(
      `${bill.key} is a suggested bill to pay; record it first with money_propose record_bill before marking it paid. Nothing was asked.`,
    );
  if (bill.state === "dropped")
    return yield* refuse(`${bill.key} is void, so it can't be marked paid. Nothing was asked.`);
  if (bill.state === "done")
    return yield* refuse(`${bill.key} is already paid. Nothing was asked.`);
  if (bill.state !== "open")
    return yield* refuse(`${bill.key} isn't an open bill to pay. Nothing was asked.`);

  const zone = yield* ownerZone(orgId);
  const today = dayIn(yield* Clock.currentTimeMillis, zone);
  const day = input.day ?? today;
  if (day > today)
    return yield* refuse(
      `A bill can't be marked paid on ${day}, which is after today (${today}). Nothing was asked.`,
    );

  return {
    kind: "mark_bill_paid",
    amountMinor: bill.amountMinor,
    currency: bill.currency ?? (yield* homeCurrency(orgId)),
    day,
    bill: {
      recordId: bill.recordId,
      key: bill.key,
      rev: bill.rev,
      vendor: fieldText(parseFields(bill.fieldsJson), "vendor") ?? bill.title,
    },
    draw,
  } satisfies BillPaidPlan;
});

export const billPaidLabel = (plan: BillPaidPlan) => `Mark ${plan.bill.key} paid`;
export const billPaidLine = (plan: BillPaidPlan) =>
  hasBankDebit(plan)
    ? `${plan.key}, ${paidAmount(plan)} paid ${shortDay(plan.day)}, for the bill ${plan.bill.key} from ${lineVendor(plan.bill.vendor)}`
    : `${plan.bill.key} from ${lineVendor(plan.bill.vendor)}, ${paidAmount(plan)}, paid ${dayText(plan.day)} (no bank line)`;

export const billPaidBlocks = (plan: BillPaidPlan): ReadonlyArray<AvalonAskBlock> | undefined => {
  if (hasBankDebit(plan)) return undefined;
  const note = "Marks this bill paid only; In the bank doesn't move.";
  return [
    {
      type: "table",
      rows: [
        { label: "Bill", value: `${plan.bill.key} · ${lineVendor(plan.bill.vendor)}` },
        { label: "Amount", value: paidAmount(plan) },
        { label: "Paid on", value: dayText(plan.day) },
      ],
      fallback: billPaidLine(plan),
    },
    { type: "text", text: note, fallback: note },
  ];
};

export const markBillPaid = Effect.fn("AvalonBillCard.markPaid")(function* (
  orgId: AvalonOrgId,
  plan: BillPaidPlan,
  writer: Writer,
  records: AvalonRecords["Service"],
) {
  if (!hasBankDebit(plan)) {
    const current = yield* records.get(orgId, plan.bill.key);
    if (
      current === undefined ||
      current.recordId !== plan.bill.recordId ||
      current.rev !== plan.bill.rev ||
      current.state !== "open" ||
      current.confirmed !== 1
    )
      return undefined;
    const dateAt = endOfDay(plan.day, yield* ownerZone(orgId));
    const preserveDue = current.dueAt === null && current.dateAt !== null;
    yield* records.update(
      orgId,
      writer,
      plan.bill.key,
      {
        state: "done",
        dateAt,
        dateAllDay: true,
        ...(preserveDue ? { dueAt: current.dateAt, dueAllDay: current.dateAllDay === 1 } : {}),
      },
      plan.bill.rev,
    );
    return {
      title: MARKED_BILL_PAID,
      text: `${plan.bill.key} is marked paid on ${dayText(plan.day)}. In the bank did not change.`,
    } satisfies AvalonChoiceOutcome;
  }

  const def = yield* findBankList(orgId);
  const match = yield* billMatch(orgId, plan.recordId);
  if (
    def === undefined ||
    match === undefined ||
    match.debit.key !== plan.key ||
    match.debit.rev !== plan.rev ||
    match.debit.date !== plan.day ||
    match.bill.recordId !== plan.bill.recordId ||
    match.bill.rev !== plan.bill.rev
  ) {
    yield* retell(orgId, billPaidFactKey(plan.key));
    return undefined;
  }
  const dateAt = endOfDay(plan.day, yield* ownerZone(orgId));
  yield* records.update(
    orgId,
    writer,
    plan.bill.key,
    { state: "done", dateAt, dateAllDay: true },
    plan.bill.rev,
  );
  yield* records.update(
    orgId,
    writer,
    plan.key,
    {
      state: bankStates(def).explained,
      ...(def.categories.includes("expense") ? { category: "expense" } : {}),
    },
    plan.rev,
  );
  yield* records.link(orgId, writer, plan.bill.recordId, {
    kind: "record",
    target: plan.recordId,
    relation: "evidence",
    label: `${plan.day} · ${plan.key}`,
  });
  yield* records.link(orgId, writer, plan.recordId, {
    kind: "record",
    target: plan.bill.recordId,
    relation: "relates",
    label: plan.bill.key,
  });
  return {
    title: MARKED_BILL_PAID,
    text: `${plan.bill.key} is paid on ${shortDay(plan.day)} by ${plan.key}, which is explained in Bank transactions.`,
  } satisfies AvalonChoiceOutcome;
});
