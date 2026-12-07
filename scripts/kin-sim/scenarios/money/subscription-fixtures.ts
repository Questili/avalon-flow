import {
  KinListDefinition,
  KinListsResult,
  KinRecord,
  KinWorkListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle } from "../../types.ts";
import { hang, plainMoney, replace, scene } from "./fixtures.ts";
import { listMatch, listMethod } from "./invoice-fixtures.ts";
import { definitions } from "./list-definition-fixtures.ts";

const decodeLists = Schema.decodeUnknownSync(KinListsResult);
const encodeLists = Schema.encodeSync(KinListsResult);
const decodeList = Schema.decodeUnknownSync(KinWorkListResult);
const encodeList = Schema.encodeSync(KinWorkListResult);
const decodeRecord = Schema.decodeUnknownSync(KinRecord);
const decodeDef = Schema.decodeUnknownSync(KinListDefinition);

function setupSubscriptions(mode: "loading" | "none" | "many") {
  return async (sim: SimHandle) => {
    const baseLists = decodeLists(await sim.rpc("owner", definitions));
    const baseInvoices = decodeList(await sim.rpc("owner", listMethod, listMatch));
    const seed = baseLists.lists.find((list) => list.list === "invoices");
    const baseRecord = baseInvoices.records[0];
    if (!seed || !baseRecord) throw new Error("The lifecycle invoice is needed for this fixture");
    const list = "subscriptions";
    const { numbering: _numbering, payments: _payments, ...plain } = seed;
    const titles = [
      "Press scheduling",
      "Proof library",
      "Workshop sample archive",
      "Design portal",
    ];
    const def = decodeDef({
      ...plain,
      list,
      name: "Subscriptions",
      prefix: "SUB",
      builtIn: false,
      fields: [
        {
          key: "cycle",
          type: "choice",
          label: "Cycle",
          choices: ["Monthly", "Yearly"],
          sensitive: false,
        },
      ],
      states: ["open", "dropped"],
      stateLabels: { open: "Active", dropped: "Cancelled" },
      defaultState: "open",
      archivedAt: null,
      open: mode === "many" ? titles.length - 1 : 0,
    });
    const { balance: _balance, received: _received, ...record } = baseRecord;
    const records =
      mode !== "many"
        ? []
        : titles.map((title, index) =>
            decodeRecord({
              ...record,
              title,
              key: `SUB-${20 + index}`,
              recordId: `sim_subscription_${index}`,
              list,
              state: index === titles.length - 1 ? "dropped" : "open",
              fields: { cycle: index === 0 ? "Yearly" : "Monthly" },
              late: false,
            }),
          );
    await sim.setRules([
      plainMoney,
      replace(
        definitions,
        encodeLists({
          ...baseLists,
          lists: [...baseLists.lists.filter((one) => one.list !== list), def],
        }),
      ),
      mode === "loading"
        ? hang(listMethod, { list })
        : replace(
            listMethod,
            encodeList({
              ...baseInvoices,
              records,
              total: records.length,
              nextCursor: null,
            }),
            { list },
          ),
    ]);
  };
}

export function subscriptionScene(mode: "loading" | "none" | "many") {
  const text =
    mode === "loading"
      ? "Loading subscriptions"
      : mode === "none"
        ? "Nothing active."
        : "Press scheduling";
  return scene(
    `subscriptions.${mode}`,
    `Subscriptions: ${mode}`,
    "money?subscriptions=true",
    text,
    {
      setup: setupSubscriptions(mode),
      phone: "Money → More in Money → Subscriptions",
      covers: [`phone.money.subscriptions.${mode}`],
    },
  );
}
