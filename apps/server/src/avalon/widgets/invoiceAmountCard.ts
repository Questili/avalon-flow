import type { AvalonMoney } from "@t3tools/contracts";

import { capText } from "../text.ts";
import { formatMoney } from "../work/money.ts";
import { isInvoiceDraft } from "../work/registers.ts";
import type { InvoiceAmountPlan } from "./cardPlans.ts";

const owedOn = (to: { readonly minor: number; readonly currency: string }, paidMinor: number) =>
  formatMoney({ minor: to.minor - paidMinor, currency: to.currency });
const wasAmount = (plan: Pick<InvoiceAmountPlan, "from">) =>
  plan.from === null ? "no amount yet" : formatMoney(plan.from);
const capitalised = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/**
 * What else the tap changes, from the state Avalon's record holds and the state the write leaves it
 * in (`settledState`, the write's own rule): Paid, owed again, staying Paid, or neither.
 */
const amountStatus = (
  plan: Pick<InvoiceAmountPlan, "to" | "paidMinor" | "receivedMinor" | "state" | "after">,
) => {
  const was = statusOf(plan.state);
  const now = statusOf(plan.after);
  const owed = owedOn(plan.to, plan.paidMinor);
  // A credit note or TDS settles it without money coming in: "paid in full" is money received.
  const paid =
    (plan.receivedMinor ?? 0) >= plan.to.minor
      ? "it is paid in full and marked Paid"
      : "its balance is settled and it is marked Paid";
  if (was !== now)
    return {
      text:
        now === "Paid"
          ? paid
          : now === "Owed"
            ? `it is owed again: ${owed}`
            : `it becomes a ${now}`,
      row: { value: now, was },
    };
  return now === "Paid"
    ? { text: "it stays Paid", row: { value: "Paid, unchanged" } }
    : now === "Draft"
      ? { text: "it stays a Draft, owing nothing", row: { value: "Draft, unchanged" } }
      : { text: `${owed} stays owed on it`, row: undefined };
};
/**
 * An invoice's status as Avalon's record holds it, by the rule `owesIn` applies: Paid owes nothing,
 * a Draft (`isInvoiceDraft`) owes nothing, any other live state owes its balance.
 */
const statusOf = (state: InvoiceAmountPlan["state"]) =>
  state === "done"
    ? ("Paid" as const)
    : state !== undefined && isInvoiceDraft("invoices", state)
      ? ("Draft" as const)
      : ("Owed" as const);
const taxable = (amount: { readonly minor: number; readonly currency: string }, tax: AvalonMoney) =>
  formatMoney({ minor: amount.minor - tax.minor, currency: amount.currency });
/** The tax the change leaves, and the taxable figure exports print (amount less tax), before and after. */
export const taxText = (plan: Pick<InvoiceAmountPlan, "from" | "to" | "tax">) => {
  const tax = plan.tax ?? null;
  if (tax === null) return undefined;
  if (tax.currency !== plan.to.currency) return `tax stays ${formatMoney(tax)}`;
  const was = plan.from === null ? undefined : taxable(plan.from, tax);
  return `tax stays ${formatMoney(tax)} (taxable ${was === undefined ? "" : `${was} → `}${taxable(plan.to, tax)})`;
};
export const amountShown = (plan: InvoiceAmountPlan) => {
  const button = `Change ${plan.number} to ${formatMoney(plan.to)}`;
  const tax = taxText(plan);
  return {
    button: button.length <= 80 ? button : `Change ${plan.key} to ${formatMoney(plan.to)}`,
    line: capText(
      `${plan.number}: ${wasAmount(plan)} becomes ${formatMoney(plan.to)}; ${amountStatus(plan).text}${
        tax === undefined ? "" : `; ${tax}`
      }`,
      200,
    ),
  };
};

export const amountCard = (plan: InvoiceAmountPlan & { readonly tax: AvalonMoney | null }) => {
  const { from, to, paidMinor, tax } = plan;
  const owedBefore = statusOf(plan.state) === "Owed";
  const owedAfter = statusOf(plan.after) === "Owed";
  const shown = amountShown(plan);
  const status = amountStatus(plan).row;
  return {
    ...shown,
    show: [
      {
        type: "table" as const,
        rows: [
          {
            label: "Amount",
            value: formatMoney(to),
            was: from === null ? "No amount" : formatMoney(from),
          },
          // A Paid invoice or a Draft owes nothing by Avalon's record, whatever its payments add up to.
          ...(!owedBefore && !owedAfter
            ? []
            : [
                {
                  label: "Still owed",
                  value: owedAfter ? owedOn(to, paidMinor) : "Nothing",
                  was: owedBefore
                    ? from === null
                      ? "Nothing"
                      : owedOn(from, paidMinor)
                    : `Nothing, it is ${statusOf(plan.state) === "Paid" ? "Paid" : "a Draft"}`,
                },
              ]),
          ...(status === undefined ? [] : [{ label: "Status", ...status }]),
          ...(tax === null
            ? []
            : [
                { label: "Tax", value: `${formatMoney(tax)}, unchanged` },
                ...(tax.currency === to.currency
                  ? [
                      {
                        label: "Taxable",
                        value: taxable(to, tax),
                        ...(from === null ? {} : { was: taxable(from, tax) }),
                      },
                    ]
                  : []),
              ]),
        ],
        fallback: shown.line,
      },
    ],
  };
};

export const amountReceipt = (plan: InvoiceAmountPlan, tax: string | undefined) => {
  return {
    title: "Amount changed",
    text: `${plan.number} is ${formatMoney(plan.to)} now; it was ${wasAmount(plan)}. ${capitalised(amountStatus(plan).text)}.${tax === undefined ? "" : ` Its ${tax}.`}`,
  };
};
