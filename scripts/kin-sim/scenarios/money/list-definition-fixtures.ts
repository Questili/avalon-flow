import { KinListsResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle } from "../../types.ts";
import { plainMoney, replace } from "./fixtures.ts";

export const definitions = "kin.work.lists";
export const archivedLists = { archived: true };

const decode = Schema.decodeUnknownSync(KinListsResult);
const encode = Schema.encodeSync(KinListsResult);

export function invoiceDefinition(mode: "hidden" | "archived") {
  return async (sim: SimHandle) => {
    const answer = decode(await sim.rpc("owner", definitions, archivedLists));
    const lists =
      mode === "hidden"
        ? answer.lists.filter((list) => list.list !== "invoices")
        : answer.lists.map((list) =>
            list.list !== "invoices" ? list : { ...list, archivedAt: "2026-12-01T10:00:00.000Z" },
          );
    await sim.setRules([
      plainMoney,
      replace(definitions, encode({ ...answer, lists }), archivedLists),
    ]);
  };
}
