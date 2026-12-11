import { KIN_SCOPE_OWNERS, isKinCurrency, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import type { MoneyKind, MoneyStatus } from "./MoneyLedger.ts";

// Copies Money's entries (`kin_records`) and their payments (`kin_record_payments`) into the
// ledger, reading them only. One record goes in whole or not at all, and once: a record already
// copied is left as it is, so running it again adds only what is new. Not a sync.

const KINDS: Readonly<Record<string, MoneyKind>> = {
  invoices: "invoice",
  expenses: "expense",
  receipts: "receipt",
  credit_notes: "credit_note",
};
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

interface RecordRow {
  readonly recordId: string;
  readonly registerId: string;
  readonly title: string;
  readonly state: string;
  readonly partyId: string | null;
  readonly dueAt: number | null;
  readonly dateAt: number | null;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly confirmed: number;
  readonly fieldsJson: string;
  readonly scopeId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly closedAt: number | null;
}

interface PaymentRow {
  readonly paymentId: string;
  readonly recordId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paidOn: string;
  readonly note: string;
  readonly withheld: number;
  readonly createdAt: number;
  readonly voidedAt: number | null;
}

type Skip = keyof MoneyBackfillResult["skipped"];

const readFields = (json: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Tax as Money keeps it: `{ minor, currency }` in the entry's currency; absent is none. */
const readTax = (value: unknown, currency: string): number | undefined => {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "object") return undefined;
  const { minor, currency: taxCurrency } = value as { minor?: unknown; currency?: unknown };
  return typeof minor === "number" && Number.isSafeInteger(minor) && taxCurrency === currency
    ? minor
    : undefined;
};

/** Money's states that mean settled: paid, or for a receipt, issued for money received. */
const settledState = (kind: MoneyKind, state: string) =>
  state === "done" || (kind === "receipt" && state === "waiting");

/** Copies one company's money entries into the ledger; see the file comment. */
export const backfillMoneyLedger = Effect.fn("MoneyLedger.backfill")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const day = (ms: number | null) => (ms === null ? null : dayIn(ms, zone));
  let entries = 0;
  let payments = 0;
  let already = 0;
  const skipped: Record<Skip, number> = {
    malformed: 0,
    noAmount: 0,
    suggestion: 0,
    inconsistent: 0,
  };

  const copy = Effect.fn("MoneyLedger.backfillRecord")(function* (
    row: RecordRow,
    paid: ReadonlyArray<PaymentRow>,
  ) {
    const kind = KINDS[row.registerId];
    if (kind === undefined) return "malformed" as const;
    if (row.confirmed === 0) return "suggestion" as const;
    if (row.amountMinor === null || row.currency === null) return "noAmount" as const;
    const fields = readFields(row.fieldsJson);
    if (
      fields === undefined ||
      !isKinCurrency(row.currency) ||
      !Number.isSafeInteger(row.amountMinor)
    )
      return "malformed" as const;
    const currency = row.currency;
    const total = row.amountMinor;
    const tax = readTax(fields.tax, currency);
    if (tax === undefined) return "malformed" as const;
    const subtotal = total - tax;
    if (!Number.isSafeInteger(subtotal)) return "inconsistent" as const;
    if (kind !== "expense" && (subtotal < 0 || tax < 0)) return "inconsistent" as const;
    if (
      paid.some(
        (payment) =>
          payment.currency !== currency ||
          !Number.isSafeInteger(payment.amountMinor) ||
          payment.amountMinor <= 0,
      )
    )
      return "inconsistent" as const;
    const standing = paid
      .filter((payment) => payment.voidedAt === null)
      .reduce((sum, payment) => sum + payment.amountMinor, 0);
    const size = Math.abs(total);
    if (!Number.isSafeInteger(standing) || standing > size) return "inconsistent" as const;
    // Another run may have copied it since the page was read; this write transaction can't race it.
    const [copied] = yield* sql`SELECT 1 FROM kin_money_entries
      WHERE org_id = ${orgId} AND source_record_id = ${row.recordId} LIMIT 1`;
    if (copied !== undefined) return "already" as const;
    const voided = row.state === "dropped";
    // Money settles an expense or receipt by its state alone: the rest is one settling payment.
    const settle = !voided && settledState(kind, row.state) ? size - standing : 0;
    const paidMinor = standing + settle;
    const status: MoneyStatus = voided
      ? "void"
      : paidMinor === size && (paidMinor > 0 || settledState(kind, row.state))
        ? "paid"
        : paidMinor > 0
          ? "partial"
          : row.state === "open" && kind !== "expense"
            ? "draft"
            : "open";
    const rawNumber = typeof fields.number === "string" ? fields.number.trim() : "";
    const number = rawNumber === "" ? null : rawNumber;
    if (number !== null && !voided) {
      const [taken] = yield* sql`SELECT 1 FROM kin_money_entries WHERE org_id = ${orgId}
        AND kind = ${kind} AND number = ${number} AND status <> 'void' LIMIT 1`;
      if (taken !== undefined) return "inconsistent" as const;
    }
    const entryId = `rec:${row.recordId}`;
    const voidedAt = voided ? (row.closedAt ?? row.updatedAt) : null;
    yield* sql`INSERT INTO kin_money_entries (org_id, entry_id, kind, scope_id, status, number,
        counterparty_id, title, currency, subtotal_minor, tax_minor, total_minor, paid_minor,
        issued_date, due_date, source_record_id, created_at, updated_at, voided_at, void_reason)
      VALUES (${orgId}, ${entryId}, ${kind}, ${row.scopeId ?? KIN_SCOPE_OWNERS}, ${status},
        ${number}, ${row.partyId}, ${row.title}, ${currency}, ${subtotal}, ${tax}, ${total},
        ${paidMinor}, ${day(row.dateAt)}, ${day(row.dueAt)}, ${row.recordId}, ${row.createdAt},
        ${row.updatedAt}, ${voidedAt}, ${voided ? "Void in Money" : null})`;
    for (const payment of paid) {
      const paymentId = `pay:${payment.paymentId}`;
      const reversalId = payment.voidedAt === null ? null : `rev:${payment.paymentId}`;
      yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
          currency, paid_date, method, reference, reversed_by_payment_id, source_payment_id,
          created_at)
        VALUES (${orgId}, ${paymentId}, ${entryId}, ${payment.amountMinor}, ${currency},
          ${payment.paidOn}, ${payment.withheld === 1 ? "withheld" : null},
          ${payment.note === "" ? null : payment.note}, ${reversalId}, ${payment.paymentId},
          ${payment.createdAt})`;
      if (reversalId !== null && payment.voidedAt !== null)
        yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
            currency, paid_date, reverses_payment_id, created_at)
          VALUES (${orgId}, ${reversalId}, ${entryId}, ${payment.amountMinor}, ${currency},
            ${dayIn(payment.voidedAt, zone)}, ${paymentId}, ${payment.voidedAt})`;
    }
    if (settle > 0) {
      const at = row.closedAt ?? row.dateAt ?? row.updatedAt;
      yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
          currency, paid_date, reference, source_payment_id, created_at)
        VALUES (${orgId}, ${`settle:${row.recordId}`}, ${entryId}, ${settle}, ${currency},
          ${dayIn(at, zone)}, 'Settled in Money', ${`record:${row.recordId}`}, ${at})`;
    }
    return (
      paid.length +
      paid.filter((payment) => payment.voidedAt !== null).length +
      (settle > 0 ? 1 : 0)
    );
  });

  let after = "";
  let rows: ReadonlyArray<RecordRow>;
  // Each page starts past the last record read, so the pages end with the records.
  do {
    rows = yield* sql<RecordRow>`SELECT record_id AS "recordId", register_id AS "registerId",
        title, state, party_id AS "partyId", due_at AS "dueAt", date_at AS "dateAt",
        amount_minor AS "amountMinor", currency, confirmed, fields_json AS "fieldsJson",
        scope_id AS "scopeId", created_at AS "createdAt", updated_at AS "updatedAt",
        closed_at AS "closedAt"
      FROM kin_records
      WHERE org_id = ${orgId} AND register_id IN ${sql.in(Object.keys(KINDS))}
        AND record_id > ${after}
      ORDER BY record_id LIMIT ${PAGE}`;
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.recordId;
    const ids = rows.map((row) => row.recordId);
    const done = new Set(
      (yield* sql<{ id: string }>`SELECT source_record_id AS id FROM kin_money_entries
        WHERE org_id = ${orgId} AND source_record_id IN ${sql.in(ids)}`).map((row) => row.id),
    );
    const fresh = ids.filter((id) => !done.has(id));
    already += ids.length - fresh.length;
    const paymentRows =
      fresh.length === 0
        ? []
        : yield* sql<PaymentRow>`SELECT payment_id AS "paymentId", record_id AS "recordId",
              amount_minor AS "amountMinor", currency, paid_on AS "paidOn", note, withheld,
              created_at AS "createdAt", voided_at AS "voidedAt"
            FROM kin_record_payments
            WHERE org_id = ${orgId} AND record_id IN ${sql.in(fresh)}
            ORDER BY record_id, created_at, payment_id`;
    for (const row of rows) {
      if (done.has(row.recordId)) continue;
      const outcome = yield* sql.withTransaction(
        copy(
          row,
          paymentRows.filter((payment) => payment.recordId === row.recordId),
        ),
      );
      if (typeof outcome === "number") {
        entries += 1;
        payments += outcome;
      } else if (outcome === "already") already += 1;
      else skipped[outcome] += 1;
    }
  } while (rows.length === PAGE);
  return { entries, payments, already, skipped } satisfies MoneyBackfillResult;
});
