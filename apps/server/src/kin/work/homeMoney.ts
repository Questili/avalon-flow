import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { columnOf, readCatalog, tableOf } from "../spaceEngine/store/catalog.ts";

/**
 * Whether any record keeps an amount in the home currency. It is stored as a bare number, so
 * another home currency would make it so many of that one: 500 rupees would read as 50,000 yen.
 */
export const homeMoneyKept = Effect.fn("KinCompanyProfile.homeMoneyKept")(function* (
  orgId: KinOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const table of (yield* readCatalog(orgId)).values()) {
    const kept = [...table.live.values()].filter((one) => one.type === "money:home");
    if (kept.length === 0) continue;
    const some = kept.map((one) => `${columnOf(one.field)} IS NOT NULL`).join(" OR ");
    const [row] = yield* sql.unsafe<{ rid: number }>(
      `SELECT rid FROM ${tableOf(table.kind)} WHERE ${some} LIMIT 1`,
    );
    if (row !== undefined) return true;
  }
  return false;
});
