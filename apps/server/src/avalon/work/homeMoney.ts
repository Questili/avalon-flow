import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { columnOf, readCatalog, tableOf } from "../spaceEngine/store/catalog.ts";

/**
 * Whether any record keeps an amount in the home currency. It is stored as a bare number, so
 * another home currency would make it so many of that one: 500 rupees would read as 50,000 yen.
 */
export const homeMoneyKept = Effect.fn("AvalonCompanyProfile.homeMoneyKept")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const table of (yield* readCatalog(orgId)).values()) {
    const kept = [...table.live.values()].filter((one) => one.type === "money:home");
    if (kept.length === 0) continue;
    const some = kept.map((one) => `${columnOf(one.field)} IS NOT NULL`).join(" OR ");
    const [row] = yield* sql.unsafe<{ rid: number }>(
      `SELECT rid FROM ${tableOf(table.kind)} WHERE gone_at IS NULL AND (${some}) LIMIT 1`,
    );
    if (row !== undefined) return true;
  }
  return false;
});

/**
 * Records made before the company chose its country hold no amount, only that their currency isn't
 * known. Once it is, theirs is the home one, as it is for anything made after.
 */
export const settleCurrency = Effect.fn("AvalonCompanyProfile.settleCurrency")(function* (
  orgId: AvalonOrgId,
  currency: string,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const table of (yield* readCatalog(orgId)).values())
    yield* sql.unsafe(`UPDATE ${tableOf(table.kind)} SET cur = ? WHERE cur = ?`, [
      currency,
      AVALON_NO_CURRENCY,
    ]);
});
