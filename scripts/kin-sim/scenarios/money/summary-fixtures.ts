import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinAccessMeResult,
  KinMoneySummary,
  KinWorkListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { plainMoney, replace } from "./fixtures.ts";

const decodeMe = Schema.decodeUnknownSync(KinAccessMeResult);
const encodeMe = Schema.encodeSync(KinAccessMeResult);
const decodeSummary = Schema.decodeUnknownSync(KinMoneySummary);
const encodeSummary = Schema.encodeSync(KinMoneySummary);
const decodeList = Schema.decodeUnknownSync(KinWorkListResult);

export function countryFirst(person: "owner" | "teammate") {
  return async (sim: SimHandle) => {
    const method = "kin.access.me";
    const me = decodeMe(await sim.rpc(person, method));
    await sim.setRules([
      {
        ...replace(
          method,
          encodeMe({
            ...me,
            country: null,
            countryNeeded: true,
            places: {
              clients: me.places?.clients ?? false,
              docs: me.places?.docs ?? false,
              money: true,
            },
            refused: { docs: me.refused?.docs ?? true, money: false },
          }),
        ),
        match: { method, person: me.personId },
      },
    ]);
  };
}

export function moneySummary(
  kind: "spent" | "no-owed" | "suggested",
  ...rules: ReadonlyArray<SimRule>
) {
  return async (sim: SimHandle) => {
    const method = "kin.work.money";
    const raw = await sim.rpc("owner", method, { upcomingRows: false });
    if (typeof raw !== "object" || raw === null) throw new Error("Money returned no seed summary");
    // The verify RPC sees null estimates on plain reads; the fixture sends the optional field absent.
    const { about: _about, ...seed } = raw as Record<string, unknown>;
    const summary = decodeSummary(seed);
    const currency = summary.owed.total[0]?.currency ?? KIN_DEFAULT_HOME_CURRENCY;
    const printing = { currency, minor: 124_500 };
    const postage = { currency, minor: 38_200 };
    const spent = {
      total: [{ currency, minor: printing.minor + postage.minor }],
      byCategory: [
        { category: "Studio printing", total: [printing] },
        { category: "Postage", total: [postage] },
      ],
    };
    if (kind !== "suggested") {
      const owed =
        kind === "no-owed"
          ? {
              total: [],
              overdue: [],
              invoices: 0,
              overdueInvoices: 0,
              byClient: [],
            }
          : summary.owed;
      await sim.setRules([
        plainMoney,
        replace(
          method,
          encodeSummary({
            ...summary,
            owed,
            spent: { ...summary.spent, thisMonth: spent },
            spentThisFinancialYear: spent.total,
          }),
        ),
      ]);
      return;
    }
    const invoicePage = decodeList(await sim.rpc("owner", "kin.work.list", { list: "invoices" }));
    const row = invoicePage.records[0];
    if (!row) throw new Error("No invoice seed row to adapt into a suggested expense");
    const { balance: _balance, received: _received, ...source } = row;
    const suggested = decodeSummary({
      ...summary,
      suggested: [
        {
          listName: "Expenses",
          record: {
            ...source,
            key: "E-62",
            recordId: "rec_sim_marketing_print",
            list: "expenses",
            title: "Printed sample pack",
            state: "done",
            fields: {},
            amount: printing,
            confirmed: false,
            late: false,
          },
        },
      ],
      suggestedLists: [{ list: "expenses", listName: "Expenses", count: 1 }],
    });
    await sim.setRules([plainMoney, replace(method, encodeSummary(suggested)), ...rules]);
  };
}
