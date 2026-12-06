import { KIN_DEFAULT_HOME_CURRENCY, KinListsResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { plainMoney, replace } from "./fixtures.ts";

const decodeLists = Schema.decodeUnknownSync(KinListsResult);
const encodeLists = Schema.encodeSync(KinListsResult);
const listDefinitions = "kin.work.lists";

export function expenseLists(...rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => {
    const answer = decodeLists(await sim.rpc("owner", listDefinitions));
    const held = answer.lists.find((list) => list.list === "expenses");
    const expenses = {
      list: "expenses",
      name: "Expenses",
      prefix: "EXP",
      currency: KIN_DEFAULT_HOME_CURRENCY,
      amount: true,
      builtIn: false,
      sensitive: true,
      archivedAt: null,
      rev: 1,
      open: 0,
      fields: [{ key: "fundedBy", label: "Funded by", type: "person", sensitive: false }],
      states: ["waiting", "done"],
      stateLabels: { waiting: "To pay", done: "Paid" },
      defaultState: "done",
      ...held,
      categories: ["Studio printing", "Workshop couriers"],
    };
    await sim.setRules([
      plainMoney,
      replace(
        listDefinitions,
        encodeLists(
          decodeLists({
            ...answer,
            lists: [...answer.lists.filter((list) => list.list !== "expenses"), expenses],
          }),
        ),
      ),
      ...rules,
    ]);
  };
}
