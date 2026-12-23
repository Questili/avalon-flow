import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { KinOrgId, KinRecordState } from "@t3tools/contracts";
import { type ListDef, listDef } from "./registers.ts";

/**
 * Bank transactions: every statement row Kin has saved, one entry each, in a list Kin makes
 * itself or adopts when the owner already keeps one by that name (an import's, say). A row is
 * the same row however often it is sent: by account, day, amount, reference or narration, and
 * its place among identical rows that day. Its amount is never spend or income in Money.
 */

const BANK_LIST_ID = "bank_transactions";

/**
 * A list Kin may take as the bank: the company's own, never a team list, which is the team's.
 * K251 repeats this in its own SQL; a migration test runs the same lists through both.
 */
const bankCandidate = (sql: SqlClient.SqlClient) =>
  sql`built_in = 0 AND json_type(definition_json, '$.team') IS NOT 'true'`;

/**
 * The company's bank register: the list Kin marked as it (`ensureBankList`), else Kin's own id
 * when Kin may take it. Read only, so there may be none yet. Renamed, it is still the bank.
 */
export const findBankList = Effect.fn("KinBankList.find")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT register_id AS id FROM kin_registers
    WHERE org_id = ${orgId} AND built_in = 0
      AND (bank_register = 1 OR (register_id = ${BANK_LIST_ID} AND ${bankCandidate(sql)}))
    ORDER BY bank_register DESC LIMIT 1`;
  return row === undefined ? undefined : yield* listDef(orgId, row.id);
});

/** The states a row moves between, in whatever states the adopted list has. */
export const bankStates = (def: ListDef) => {
  const explained: KinRecordState = def.states.includes("done") ? "done" : def.defaultState;
  return {
    open: def.states.includes("open") ? ("open" as const) : def.defaultState,
    explained,
    ignored: def.states.includes("dropped") ? ("dropped" as const) : explained,
  };
};

/** A card's payment from a Bank transactions credit: `bank-credit:<credit id>:<card>:<part>`. */
export const BANK_CREDIT_ORIGIN = "bank-credit:";

export type KnownRow = {
  readonly recordId: string;
  readonly key: string;
  readonly state: KinRecordState;
};
