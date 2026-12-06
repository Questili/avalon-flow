import type { KinCash, KinNamedFigure } from "@t3tools/contracts";

import { plainMoney, replace } from "./fixtures.ts";

const asOf = "2026-12-01T18:29:59.999Z";
const day = "2026-12-01";
const account = "Cedar Mutual ••4816";
const amount = (minor: number) => ({ currency: "INR", minor });
const balance = {
  name: "cash.balance",
  label: account,
  values: [amount(4_668_000)],
  asOf,
  basis: "bank",
  source: "statement",
} satisfies typeof KinNamedFigure.Encoded;

export const partner = {
  name: "partners.owed",
  label: "Rhea Kapoor",
  partnerPersonId: "kin-default-owner",
  basis: "recorded",
  values: [amount(191_200)],
  asOf,
  line: "2 reimbursements confirmed; no open entries from this statement",
  behind: { _tag: "entries", keys: [], rows: [], more: 0 },
} satisfies typeof KinNamedFigure.Encoded;

const cash: typeof KinCash.Encoded = {
  asOf,
  today: day,
  timeZone: "Asia/Kolkata",
  known: true,
  accounts: [
    {
      label: account,
      kind: "account",
      balance: balance.values[0]!,
      on: day,
      stale: false,
      ageDays: 0,
      check: "adds_up",
      cannotTellApart: false,
      newerRead: {
        on: "2026-12-03",
        balance: amount(4_923_050),
        standing: "not yet confirmed",
      },
    },
  ],
  notOfRecord: [
    {
      label: "Juniper Card ••6308",
      kind: "card",
      balance: amount(-281_200),
      on: day,
      standing: "its totals don't check out",
    },
  ],
  byCurrency: [],
  figures: [balance],
};

const movement = {
  name: "cash.moved_since",
  label: account,
  values: [amount(-222_000)],
  asOf,
  basis: "recorded",
  parts: [{ label: "Money out", values: [amount(-222_000)] }],
} satisfies typeof KinNamedFigure.Encoded;

const estimate = {
  name: "cash.estimate",
  label: account,
  values: [amount(4_446_000)],
  asOf,
  basis: "estimate",
} satisfies typeof KinNamedFigure.Encoded;

export function cashRules(figures: "exact" | "estimated" | "partner") {
  return [
    plainMoney,
    replace("kin.work.cash", {
      ...cash,
      figures: [
        balance,
        ...(figures === "estimated" ? [movement, estimate] : []),
        ...(figures === "partner" ? [partner] : []),
      ],
    } satisfies typeof KinCash.Encoded),
  ];
}
