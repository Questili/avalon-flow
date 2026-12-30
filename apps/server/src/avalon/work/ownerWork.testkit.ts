import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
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
