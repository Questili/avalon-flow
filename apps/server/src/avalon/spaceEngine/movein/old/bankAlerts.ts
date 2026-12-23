import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dayIn } from "../../../work/money.ts";
import { ownerZone } from "./recordRows.ts";

/** An alert's entry a statement of its account and days doesn't have. */
export interface AlertGap {
  readonly key: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly direction: "debit" | "credit" | null;
}

/** How a statement and the bank alerts of its account and days agree, for its review card. */
export interface AlertCheck {
  /** Rows that are an alert's entry already: one entry, not two. */
  readonly merged: number;
  readonly notOnStatement: ReadonlyArray<AlertGap>;
  /** Rows from the first alert's day on that no alert has. */
  readonly notInAlerts: number;
  readonly alertsSince: string;
}

export interface AlertBalance {
  readonly bank: string;
  readonly account: string;
  readonly currency: string;
  readonly balanceMinor: number;
  readonly sentAt: number;
}

/**
 * Per account, the available balance of the newest alert that printed one. A bank is one bank
 * however its senders case its name, as `bankKeyOf` folds it.
 */
const alertBalances = Effect.fn("AvalonBankAlerts.balances")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<AlertBalance>`SELECT bank, account, currency, "balanceMinor", "sentAt" FROM (
      SELECT a.bank, a.account, a.currency, a.balance_minor AS "balanceMinor",
        a.sent_at AS "sentAt", ROW_NUMBER() OVER (PARTITION BY lower(a.bank), a.account, a.currency
          ORDER BY a.sent_at DESC, a.alert_id DESC) AS newest
      FROM avalon_bank_alerts a
      WHERE a.org_id = ${orgId} AND a.balance_minor IS NOT NULL AND a.sent_at IS NOT NULL)
    WHERE newest = 1 ORDER BY lower(bank), account, currency`;
});

/** An account Money shows, as far as an alert can be matched to it. */
interface CashAccount {
  readonly kind: "account" | "card";
  readonly bank: string | null;
  readonly digits: string | null;
  readonly currency: string;
  /** The day of the statement balance it shows. */
  readonly on: string;
}

/**
 * Each alert balance beside the one statement account it is (same digits and currency, the same
 * bank or none named), when it is from after that balance's day; else on its own. One that
 * could be two accounts' is on its own, so it is never shown as either's.
 */
export const alertsBeside = Effect.fn("AvalonBankAlerts.beside")(function* <A extends CashAccount>(
  orgId: AvalonOrgId,
  accounts: ReadonlyArray<A>,
) {
  const zone = yield* ownerZone(orgId);
  const beside = new Map<A, AlertBalance>();
  const alone: Array<AlertBalance> = [];
  for (const balance of yield* alertBalances(orgId)) {
    const fits = accounts.filter(
      (one) =>
        one.kind === "account" &&
        one.currency === balance.currency &&
        one.digits === balance.account &&
        (one.bank === null || one.bank.toLowerCase() === balance.bank.toLowerCase()),
    );
    if (fits.length !== 1) alone.push(balance);
    else if (dayIn(balance.sentAt, zone) > fits[0]!.on) beside.set(fits[0]!, balance);
  }
  return { beside, alone };
});
