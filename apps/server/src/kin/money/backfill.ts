import { type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerZone } from "../work/recordRows.ts";
import { MONEY_REGISTERS, type MoneySkip, syncMoneyRecord } from "./sync.ts";

// Copies Money's records and payments into the ledger, reading them only: each record whole or
// not at all, and once, so running it again adds only what is new. `reconcile` also brings an
// already copied record back in step (`sync.ts`), for one Money changed before live writes did.

/** Records read at a time. */
const PAGE = 200;

export interface MoneyBackfillResult {
  readonly entries: number;
  readonly payments: number;
  /** Records the ledger already holds. */
  readonly already: number;
  readonly skipped: {
    /** Fields or a currency that can't be read. */
    readonly malformed: number;
    readonly noAmount: number;
    /** Suggestions nobody kept: nothing was issued or owed. */
    readonly suggestion: number;
    /** Amounts, payments or a number that break the ledger's rules. */
    readonly inconsistent: number;
  };
}

/** Copies one company's money entries into the ledger; see the file comment. */
export const backfillMoneyLedger = Effect.fn("MoneyLedger.backfill")(function* (
  orgId: KinOrgId,
  options: { readonly reconcile?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  let entries = 0;
  let payments = 0;
  let already = 0;
  const skipped: Record<MoneySkip, number> = {
    malformed: 0,
    noAmount: 0,
    suggestion: 0,
    inconsistent: 0,
  };

  // An import undone before dual writes has no record left to visit. Release its number before
  // copying new entries; sync checks the source again inside the transaction.
  if (options.reconcile === true) {
    let afterMissingId = "";
    let more: boolean;
    do {
      const missing = yield* sql<{ id: string }>`SELECT e.source_record_id AS id
        FROM kin_money_entries e WHERE e.org_id = ${orgId} AND e.source_record_id > ${afterMissingId}
          AND (e.status <> 'void' OR e.paid_minor <> 0)
          AND NOT EXISTS (SELECT 1 FROM kin_records r
            WHERE r.org_id = e.org_id AND r.record_id = e.source_record_id)
        ORDER BY e.source_record_id LIMIT ${PAGE}`;
      for (const { id } of missing)
        yield* sql.withTransaction(syncMoneyRecord(orgId, id, { zone }));
      more = missing.length === PAGE;
      if (more) afterMissingId = missing[missing.length - 1]!.id;
    } while (more);
  }

  let after = "";
  let rows: ReadonlyArray<{ readonly recordId: string }>;
  // Each page starts past the last record read, so the pages end with the records.
  do {
    rows = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId" FROM kin_records
      WHERE org_id = ${orgId} AND register_id IN ${sql.in(Object.keys(MONEY_REGISTERS))}
        AND record_id > ${after}
      ORDER BY record_id LIMIT ${PAGE}`;
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.recordId;
    const ids = rows.map((row) => row.recordId);
    const done = new Set(
      (yield* sql<{ id: string }>`SELECT source_record_id AS id FROM kin_money_entries
        WHERE org_id = ${orgId} AND source_record_id IN ${sql.in(ids)}`).map((row) => row.id),
    );
    already += done.size;
    // One short write transaction a record, so a large company never holds the writer long.
    for (const id of ids) {
      if (done.has(id)) {
        if (options.reconcile === true)
          yield* sql.withTransaction(syncMoneyRecord(orgId, id, { zone }));
        continue;
      }
      const outcome = yield* sql.withTransaction(syncMoneyRecord(orgId, id, { zone, copy: true }));
      if (typeof outcome === "object") {
        entries += 1;
        payments += outcome.payments;
      } else if (outcome === "already") already += 1;
      else if (outcome !== "absent") skipped[outcome] += 1;
    }
  } while (rows.length === PAGE);
  return { entries, payments, already, skipped } satisfies MoneyBackfillResult;
});
