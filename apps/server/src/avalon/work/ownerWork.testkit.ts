import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { vi } from "vite-plus/test";

export const demoteBeforeSave = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  afterTransactions = 0,
) => {
  const transaction = sql.withTransaction;
  const demote = sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${personId}`;
  const withDemotion: typeof transaction = (write) =>
    demote.pipe(Effect.andThen(transaction(write)));
  const spy = vi.spyOn(sql, "withTransaction");
  for (let i = 0; i < afterTransactions; i++) spy.mockImplementationOnce(transaction);
  return spy.mockImplementationOnce(withDemotion);
};

/** Expenses as an earlier release could leave it: a repayment field retired, Funded by in use. */
export const retireExpensesField = Effect.fn("test.retireExpensesField")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_registers SET rev = rev + 1, definition_json = json_set(definition_json,
      (SELECT f.fullkey || '.retired' FROM json_each(definition_json, '$.fields') f
        WHERE json_extract(f.value, '$.key') = ${key}), json('true'))
    WHERE org_id = ${orgId} AND register_id = 'expenses'`;
});
