import { KIN_MONEY_PARTS } from "@t3tools/contracts";

import { busy, disconnectedRead, failure, plainMoney, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";
import { budgetRead, morePage, receiptsRead } from "./ledger-fixtures.ts";

const changed =
  "This changed while you were looking at it. Here is the latest, so check it and try again.";
const invalid = "This money request did not complete.";

const fault = {
  offline: disconnectedRead,
  busy,
  conflict: (method: string) => failure(method, "conflict"),
  invalid: (method: string) => failure(method, "invalid_state"),
};

type Fault = keyof typeof fault;

const receiptText = (kind: Exclude<Fault, "busy">) =>
  kind === "offline"
    ? "Couldn't load receipts. Check your connection to the server and try again."
    : kind === "conflict"
      ? changed
      : invalid;

export function receiptReadFailure(kind: Exclude<Fault, "busy">) {
  return scene(`receipts.read-${kind}`, `Receipt list: ${kind}`, morePage, receiptText(kind), {
    rules: [plainMoney, fault[kind](receiptsRead)],
    phone: "Money → More in Money → Receipts",
    steps: [tap("Receipts")],
    covers: [`phone.receipts.receipts-failed-${kind}`],
  });
}

export function budgetReadFailure(kind: Exclude<Fault, "busy">) {
  return scene(`budget.read-${kind}`, `Budgets: ${kind}`, morePage, "Couldn't load budgets.", {
    rules: [plainMoney, fault[kind](budgetRead)],
    phone: "Money → More in Money → Budgets",
    steps: [tap("Budgets")],
    covers: [`phone.money.budgets.budgets-failed-${kind}`],
  });
}

export function cashReadFailure(kind: Exclude<Fault, "busy">) {
  return scene(
    `home.bank-${kind}`,
    `Money home bank figure: ${kind}`,
    "money",
    "Couldn't load the bank figure.",
    {
      rules: [plainMoney, fault[kind]("kin.work.cash")],
      phone: "Money",
      covers: [`phone.money.bank.cash-failed-${kind}`],
    },
  );
}

export function outlookReadFailure(kind: Fault) {
  const [, , forecast] = KIN_MONEY_PARTS;
  return scene(
    `${forecast}.read-${kind}`,
    `Next 30 days: ${kind}`,
    `money?money=${forecast}`,
    "Couldn't load the next 30 days.",
    {
      rules: [plainMoney, fault[kind](`kin.work.${forecast}`)],
      phone: "Money → Next 30 days",
      covers: [`phone.money.${forecast}.${forecast}-failed-${kind}`],
    },
  );
}

export function templatesReadFailure(kind: Exclude<Fault, "busy">) {
  return scene(
    `invoice.templates-${kind}`,
    `Invoice templates: ${kind}`,
    invoice,
    "Couldn't load your templates",
    {
      rules: [fault[kind]("kin.docs.recipes")],
      phone: phoneInvoice + " → More → Make its PDF",
      steps: [tap("More"), tap("Make its PDF")],
      covers: [`phone.invoice.templates-failed-${kind}`],
    },
  );
}
