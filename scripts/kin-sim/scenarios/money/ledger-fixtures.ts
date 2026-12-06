import {
  KIN_DEFAULT_HOME_CURRENCY,
  type KinBankSendersResult,
  type KinMoneyBudgets,
  type KinReceipt,
} from "@t3tools/contracts";

import { bankSenders, plainMoney, replace, tap, type } from "./fixtures.ts";

export const alertsPage = "money?settings=connections&at=kin-bank-senders";
export const phoneCompany = "Settings → Company details → Bank alert addresses";
export const submitNewSender = tap("Add bank alert address › role:button:Add address");
export const newSenderFields = [
  tap("Add address"),
  type("Alert email address", "statements@cedar-mutual.example"),
  type("Bank name", "Cedar Mutual"),
  type("Account endings", "4816, 6308"),
] as const;

export const singleBank = {
  address: "balance-notifications@cedar-mutual.example",
  bankName: "Cedar Mutual",
  state: "approved",
  accounts: ["4816", "6308"],
  firstSeenAt: null,
  decidedAt: null,
  decidedBy: null,
  recordedCount: 18,
  heldCount: 0,
} satisfies (typeof KinBankSendersResult.Encoded)["rows"][number];

export const banks = replace(bankSenders, {
  rows: [
    singleBank,
    {
      ...singleBank,
      address: "alerts@north-orchard-credit-union-international-operations.example",
      bankName: "North Orchard Credit Union",
      state: "waiting",
      accounts: [],
      recordedCount: 0,
      heldCount: 9,
      askedInChat: true,
    },
    {
      ...singleBank,
      address: "alert@juniper-card.example",
      bankName: "Juniper Card",
      state: "declined",
      accounts: ["9012"],
      recordedCount: 0,
    },
  ],
} satisfies typeof KinBankSendersResult.Encoded);

export const budgetRead = "kin.work.budgets";
export const budgetSave = "kin.work.setBudget";
export const morePage = "money?money=more";

const labels = [
  "Paper Room",
  "Pattern Archive",
  "Studio Samples",
  "Client Proofs",
  "Workshop Stock",
  "Envelope Sets",
];
export const budgetRows = [
  plainMoney,
  replace(budgetRead, {
    month: "2026-12",
    budgets: labels.map((title, i) => ({
      budgetId: `money-sim-${i}`,
      category: null,
      project: { key: `P-${60 + i}`, title },
      limit: { minor: 245_000, currency: KIN_DEFAULT_HOME_CURRENCY },
      spent: { minor: i === 0 ? 308_000 : 43_500, currency: KIN_DEFAULT_HOME_CURRENCY },
      expenses: i === 0 ? 4 : 1,
      status: i === 0 ? "over" : "ok",
    })),
  } satisfies typeof KinMoneyBudgets.Encoded),
];

export const receiptsRead = "kin.work.receipts";
export const pendingReceipt = {
  key: "RCT-50",
  number: "RCT-SIM-050",
  state: "done",
  receivedOn: "2026-12-01",
  amount: { currency: KIN_DEFAULT_HOME_CURRENCY, minor: 120_000 },
  receivedFrom: { recordId: "rec_money_sim_payer", key: "C-2", title: "Orbit Dental Care" },
  towards: "Printed samples advance",
  mode: null,
  reference: null,
  invoice: null,
  invoiceNumber: null,
  paymentId: null,
  advance: true,
  document: null,
} satisfies typeof KinReceipt.Encoded;

export const receiptRows = replace(receiptsRead, {
  receipts: [
    pendingReceipt,
    {
      ...pendingReceipt,
      key: "RCT-49",
      number: "RCT-SIM-049",
      towards: "Exhibition cards",
      invoice: "INV-1",
      invoiceNumber: "INV/26-27/004",
    },
    {
      ...pendingReceipt,
      key: "RCT-48",
      number: "RCT-SIM-048",
      towards: "Prototype deposit",
      state: "dropped",
    },
  ],
});
