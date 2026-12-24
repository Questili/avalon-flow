import { type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { homeCurrency } from "../../../work/companyProfile.ts";
import { aboutInHome, recordedRate } from "./recordedRate.ts";
import { addUp, dayIn, monthOf, shiftMonth } from "../../../work/money.ts";
import { countedEntry, keyWithheld, moneyDay, ownerZone, startOfDay } from "./recordRows.ts";

/**
 * Monthly spending limits on paid expenses: per category, per project, or a category within a
 * project, in one currency. Spent is read from the expenses each time, in the owner's zone.
 */

/** Spent at or past this share of a limit (in percent) is near it. */
const NEAR_PERCENT = 80n;

export type BudgetTarget = {
  readonly category: string | null;
  readonly projectId: string | null;
  readonly currency: string;
};
const targetOf = (target: Omit<BudgetTarget, "currency">) =>
  `${target.category?.toLowerCase() ?? ""}\u0000${target.projectId ?? ""}`;

export type BudgetStatus = "over" | "near" | "ok";
/** Over is past the limit; exactly at it, or past `NEAR_PERCENT` of it, is near. */
const statusOf = (spent: bigint, limit: bigint): BudgetStatus =>
  spent > limit ? "over" : limit > 0n && spent * 100n >= limit * NEAR_PERCENT ? "near" : "ok";

/** Every budget against what was spent in `month` (default this month), in the owner's zone. */
export const budgetsView = Effect.fn("AvalonBudgets.view")(function* (
  orgId: AvalonOrgId,
  now: number,
  month?: string,
  keyed = false,
  read: typeof recordedRate = recordedRate,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const shown = month ?? monthOf(dayIn(now, zone));
  const from = startOfDay(`${shown}-01`, zone);
  const to = startOfDay(`${shiftMonth(shown, 1)}-01`, zone);
  // An ended month's estimate takes reference rates only of its days, fetched before it ended.
  const closed = to <= now ? { day: dayIn(to - 1, zone), ended: to } : undefined;
  const budgets = yield* sql<{
    budgetId: string;
    category: string | null;
    projectId: string | null;
    projectKey: string | null;
    projectTitle: string | null;
    currency: string;
    limitMinor: number;
  }>`SELECT b.budget_id AS "budgetId", b.category, b.project_id AS "projectId",
      p.key AS "projectKey", p.title AS "projectTitle", b.currency, b.limit_minor AS "limitMinor"
    FROM avalon_money_budgets b
    LEFT JOIN avalon_records p ON p.org_id = b.org_id AND p.record_id = b.project_id
    WHERE b.org_id = ${orgId}
      ${
        keyed
          ? sql`AND NOT EXISTS (SELECT 1 FROM avalon_records r
        WHERE r.org_id = b.org_id AND r.record_id = b.project_id AND ${keyWithheld(sql)})`
          : sql``
      }
    ORDER BY b.category IS NULL, lower(b.category), p.key, b.currency`;
  if (budgets.length === 0) return { month: shown, budgets: [] };
  const home = yield* homeCurrency(orgId);
  const rateOf: typeof recordedRate = keyed
    ? (org, from, to, asOf) => read(org, from, to, asOf, true)
    : read;
  const spent = yield* sql<{
    minor: number;
    currency: string;
    category: string | null;
    projectId: string | null;
  }>`SELECT r.amount_minor AS minor, r.currency, r.category, r.project_id AS "projectId"
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'expenses' AND r.state = 'done'
      AND ${countedEntry(sql)} AND r.amount_minor IS NOT NULL AND ${moneyDay(sql)} >= ${from} AND ${moneyDay(sql)} < ${to}
      ${keyed ? sql`AND NOT ${keyWithheld(sql)}` : sql``}
    ORDER BY r.key`;
  const rows = [];
  for (const budget of budgets) {
    const onTarget = spent.filter(
      (one) =>
        (budget.category === null ||
          one.category?.toLowerCase() === budget.category.toLowerCase()) &&
        (budget.projectId === null || one.projectId === budget.projectId),
    );
    const members = onTarget.filter((one) => one.currency === budget.currency);
    // A currency with its own budget on this target is counted there, not left out here.
    const budgeted = new Set(
      budgets
        .filter((other) => targetOf(other) === targetOf(budget))
        .map((other) => other.currency),
    );
    const total = members.reduce((sum, one) => sum + BigInt(one.minor), 0n);
    const limit = BigInt(budget.limitMinor);
    const notCounted = addUp(
      onTarget.filter((one) => !budgeted.has(one.currency)),
      budget.currency,
    );
    // As a goal does: its own currency's spend beside any other, so spend only abroad still counts.
    const foreign = onTarget.filter((one) => one.currency !== budget.currency);
    const about =
      foreign.length === 0
        ? undefined
        : yield* aboutInHome(
            orgId,
            [{ currency: budget.currency, minor: Number(total) }, ...foreign],
            home,
            now,
            rateOf,
            closed,
          );
    rows.push({
      ...budget,
      spent: total,
      expenses: members.length,
      status: statusOf(total, limit),
      notCounted,
      ...(about === undefined ? {} : { about }),
    });
  }
  return { month: shown, budgets: rows };
});
export type BudgetsView = Effect.Success<ReturnType<typeof budgetsView>>;
