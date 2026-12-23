import { formatKinMoney, KinChatError, type KinMoney, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { homeCurrency } from "../../../work/companyProfile.ts";
import { farAbove, formatMoneyPlain } from "../../../work/money.ts";
import { countedEntry } from "./recordRows.ts";

/** The largest counted amount of a list in one currency, but for `except`; 0 when none. */
export const largestIn = Effect.fn("KinMoney.largestIn")(function* (
  orgId: KinOrgId,
  list: string,
  currency: string,
  except?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ largest: number | null }>`SELECT MAX(r.amount_minor) AS largest
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.register_id = ${list}
      AND r.currency = ${currency} AND r.amount_minor >= 0 AND ${countedEntry(sql)}
      AND r.record_id <> ${except ?? ""}`;
  return BigInt(row?.largest ?? 0);
});

/**
 * A person's form's amount `farAbove` flags, refused with the list's name and its largest entry
 * (null when it holds none) for the form to ask; saved again with `amountConfirmed`, it stands.
 */
export const askSlip = Effect.fn("KinMoney.askSlip")(function* (
  orgId: KinOrgId,
  def: { readonly id: string; readonly name: string },
  money: KinMoney,
  except?: string,
) {
  if (money.minor < 0) return;
  const largest = yield* largestIn(orgId, def.id, money.currency, except);
  if (farAbove(def.name, money, largest, yield* homeCurrency(orgId)) === undefined) return;
  return yield* new KinChatError({
    reason: "invalid_state",
    message:
      largest > 0n
        ? `${formatMoneyPlain(money)} is far above anything in ${def.name} so far (the largest is ${formatKinMoney(largest, money.currency)}). Check the amount.`
        : `${formatMoneyPlain(money)} is far above what ${def.name} holds so far. Check the amount.`,
    farAbove: {
      list: def.name,
      largest: largest > 0n ? { minor: Number(largest), currency: money.currency } : null,
    },
  });
});
