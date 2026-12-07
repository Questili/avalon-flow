import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinCash,
  type KinFigureEntry,
  type KinNamedFigure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle } from "../../types.ts";

import { plainMoney, replace } from "./fixtures.ts";

const asOf = "2026-12-01T18:29:59.999Z";
const day = "2026-12-01";
const account = "Cedar Mutual ••4816";
const amount = (minor: number) => ({ currency: KIN_DEFAULT_HOME_CURRENCY, minor });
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
  behind: { _tag: "entries", keys: [], rows: [], more: 0 } as const,
} satisfies typeof KinNamedFigure.Encoded;

const cash: Omit<typeof KinCash.Encoded, "timeZone"> = {
  asOf,
  today: day,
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

const decodeCash = Schema.decodeUnknownSync(KinCash);

export const partnerRoute = `money?money=entries&figure=${encodeURIComponent(
  JSON.stringify([partner.name, "person", partner.partnerPersonId]) + "\n" + partner.label,
)}`;
export const partnerPhone = "Money → Partners → Rhea Kapoor is owed";

const partnerEntry = (index: number): typeof KinFigureEntry.Encoded => ({
  key: `E-${200 + index}`,
  title: `Paper swatches – order ${index + 1}`,
  day,
  money: amount(95_600),
});

export function cashRules(
  figures: "exact" | "estimated" | "partner" | "recent" | "entries-one" | "entries-many",
) {
  return async (sim: SimHandle) => {
    const { timeZone } = decodeCash(await sim.rpc("owner", "kin.work.cash"));
    const rowCount = figures === "entries-one" ? 1 : figures === "entries-many" ? 160 : 0;
    const rows = Array.from({ length: rowCount }, (_, index) => partnerEntry(index));
    const reimbursements =
      rowCount === 0
        ? partner
        : {
            ...partner,
            values: [amount(95_600 * rowCount)],
            line: `${rowCount} expense${rowCount === 1 ? "" : "s"} they paid`,
            behind: { _tag: "entries", keys: rows.map((row) => row.key), rows, more: 0 } as const,
          };
    await sim.setRules([
      plainMoney,
      replace("kin.work.cash", {
        ...cash,
        timeZone,
        ...(figures === "recent"
          ? {
              recent: [
                {
                  key: "B-71",
                  title: "North Orchard sample deposit",
                  line: "Client payment",
                  money: amount(85_000),
                  day,
                  state: "unexplained",
                  direction: "credit",
                },
                {
                  key: "B-70",
                  title: "Workshop envelopes",
                  line: "Expense",
                  money: amount(-19_700),
                  day: "2026-11-30",
                  state: "explained",
                  direction: "debit",
                },
              ],
            }
          : {}),
        figures: [
          balance,
          ...(figures === "estimated" ? [movement, estimate] : []),
          ...(figures === "partner" || rowCount > 0 ? [reimbursements] : []),
          ...(figures === "entries-many"
            ? [
                {
                  ...partner,
                  name: "partners.holds",
                  partnerPersonId: "person-money-sim-meera",
                  label: "Meera Iyer",
                  values: [amount(38_200)],
                  line: "One customer refund",
                  behind: { _tag: "entries", keys: [], rows: [], more: 0 } as const,
                },
              ]
            : []),
        ],
      } satisfies typeof KinCash.Encoded),
    ]);
  };
}
