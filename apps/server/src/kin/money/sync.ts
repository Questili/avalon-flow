import { KIN_SCOPE_OWNERS, isKinCurrency, type KinOrgId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import type { MoneyKind, MoneyStatus } from "./MoneyLedger.ts";

// Keeps the ledger's copy of a Money record in step with it, in the caller's transaction. Payments
// are only added: one Money voids or no longer has is reversed by a row of its own. A record the
// ledger can't hold (suggestion, no amount, unreadable, inconsistent) keeps no live entry: an
// earlier copy is voided with its payments reversed, and comes back once the record is right.

export const MONEY_REGISTERS: Readonly<Record<string, MoneyKind>> = {
  invoices: "invoice",
  expenses: "expense",
  receipts: "receipt",
  credit_notes: "credit_note",
};

export type MoneySkip = "malformed" | "noAmount" | "suggestion" | "inconsistent";
/** What syncing one record did: skipped why, already copied, or copied/synced with its payments. */
export type MoneySyncOutcome =
  | MoneySkip
  | "already"
  | "absent"
  | { readonly created: boolean; readonly payments: number };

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
  readonly amountMinor: number;
  readonly currency: string;
  readonly paidOn: string;
  readonly note: string;
  readonly withheld: number;
  readonly createdAt: number;
  readonly voidedAt: number | null;
}

interface LedgerEntryRow {
  readonly entryId: string;
  readonly kind: string;
  readonly scopeId: string;
  readonly status: string;
  readonly number: string | null;
  readonly counterpartyId: string | null;
  readonly title: string;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly taxMinor: number;
  readonly totalMinor: number;
  readonly paidMinor: number;
  readonly issuedDate: string | null;
  readonly dueDate: string | null;
  readonly voidReason: string | null;
}

interface LedgerPaymentRow {
  readonly paymentId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly reversesPaymentId: string | null;
  readonly reversedByPaymentId: string | null;
  readonly sourcePaymentId: string | null;
}

const VOID_IN_MONEY = "Void in Money";
const GONE_FROM_MONEY = "No longer counted in Money";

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

interface Target {
  readonly kind: MoneyKind;
  readonly scopeId: string;
  readonly status: MoneyStatus;
  readonly number: string | null;
  readonly counterpartyId: string | null;
  readonly title: string;
  readonly currency: string;
  readonly subtotal: number;
  readonly tax: number;
  readonly total: number;
  readonly paid: number;
  /** What Money settles by the record's state alone, past its payments. */
  readonly settle: number;
  readonly issuedDate: string | null;
  readonly dueDate: string | null;
  readonly voided: boolean;
}

/** The ledger entry a record and its payments stand for, or why it has none. */
const derive = (
  row: RecordRow,
  paid: ReadonlyArray<PaymentRow>,
  zone: string,
): Target | MoneySkip => {
  const kind = MONEY_REGISTERS[row.registerId];
  if (kind === undefined) return "malformed";
  if (row.confirmed === 0) return "suggestion";
  if (row.amountMinor === null || row.currency === null) return "noAmount";
  const fields = readFields(row.fieldsJson);
  if (
    fields === undefined ||
    !isKinCurrency(row.currency) ||
    !Number.isSafeInteger(row.amountMinor)
  )
    return "malformed";
  const currency = row.currency;
  const total = row.amountMinor;
  const tax = readTax(fields.tax, currency);
  if (tax === undefined) return "malformed";
  const subtotal = total - tax;
  if (!Number.isSafeInteger(subtotal)) return "inconsistent";
  if (kind !== "expense" && (subtotal < 0 || tax < 0)) return "inconsistent";
  if (
    paid.some(
      (payment) =>
        payment.currency !== currency ||
        !Number.isSafeInteger(payment.amountMinor) ||
        payment.amountMinor <= 0,
    )
  )
    return "inconsistent";
  const standing = paid
    .filter((payment) => payment.voidedAt === null)
    .reduce((sum, payment) => sum + payment.amountMinor, 0);
  const size = Math.abs(total);
  if (!Number.isSafeInteger(standing) || standing > size) return "inconsistent";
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
  const day = (ms: number | null) => (ms === null ? null : dayIn(ms, zone));
  return {
    kind,
    scopeId: row.scopeId ?? KIN_SCOPE_OWNERS,
    status,
    number: rawNumber === "" ? null : rawNumber,
    counterpartyId: row.partyId,
    title: row.title,
    currency,
    subtotal,
    tax,
    total,
    paid: paidMinor,
    settle,
    issuedDate: day(row.dateAt),
    dueDate: day(row.dueAt),
    voided,
  };
};

const sameEntry = (entry: LedgerEntryRow, target: Target) =>
  entry.kind === target.kind &&
  entry.scopeId === target.scopeId &&
  entry.status === target.status &&
  entry.number === target.number &&
  entry.counterpartyId === target.counterpartyId &&
  entry.title === target.title &&
  entry.currency === target.currency &&
  entry.subtotalMinor === target.subtotal &&
  entry.taxMinor === target.tax &&
  entry.totalMinor === target.total &&
  entry.paidMinor === target.paid &&
  entry.issuedDate === target.issuedDate &&
  entry.dueDate === target.dueDate &&
  (target.voided ? entry.voidReason !== null : entry.voidReason === null);

/**
 * Brings the ledger's copy of one Money record in line with it; run inside the transaction that
 * wrote the record. `copy` only makes an entry the ledger lacks, as the backfill does.
 */
export const syncMoneyRecord = Effect.fn("MoneyLedger.syncRecord")(function* (
  orgId: KinOrgId,
  recordId: string,
  options: { readonly zone?: string; readonly copy?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RecordRow>`SELECT record_id AS "recordId", register_id AS "registerId",
      title, state, party_id AS "partyId", due_at AS "dueAt", date_at AS "dateAt",
      amount_minor AS "amountMinor", currency, confirmed, fields_json AS "fieldsJson",
      scope_id AS "scopeId", created_at AS "createdAt", updated_at AS "updatedAt",
      closed_at AS "closedAt"
    FROM kin_records WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  if (row !== undefined && MONEY_REGISTERS[row.registerId] === undefined)
    return "absent" satisfies MoneySyncOutcome;
  const [entry] = yield* sql<LedgerEntryRow>`SELECT entry_id AS "entryId", kind,
      scope_id AS "scopeId", status, number, counterparty_id AS "counterpartyId", title, currency,
      subtotal_minor AS "subtotalMinor", tax_minor AS "taxMinor", total_minor AS "totalMinor",
      paid_minor AS "paidMinor", issued_date AS "issuedDate", due_date AS "dueDate",
      void_reason AS "voidReason"
    FROM kin_money_entries WHERE org_id = ${orgId} AND source_record_id = ${recordId}`;
  if (entry !== undefined && options.copy === true) return "already" satisfies MoneySyncOutcome;
  if (row === undefined && entry === undefined) return "absent" satisfies MoneySyncOutcome;
  const legacy =
    row === undefined
      ? []
      : yield* sql<PaymentRow>`SELECT payment_id AS "paymentId", amount_minor AS "amountMinor",
          currency, paid_on AS "paidOn", note, withheld, created_at AS "createdAt",
          voided_at AS "voidedAt"
        FROM kin_record_payments WHERE org_id = ${orgId} AND record_id = ${recordId}
        ORDER BY created_at, payment_id`;
  const zone = options.zone ?? (yield* ownerZone(orgId));
  let target = row === undefined ? ("malformed" as const) : derive(row, legacy, zone);
  if (typeof target !== "string" && target.number !== null && !target.voided) {
    const [taken] = yield* sql`SELECT 1 FROM kin_money_entries WHERE org_id = ${orgId}
      AND kind = ${target.kind} AND number = ${target.number} AND status <> 'void'
      AND source_record_id IS NOT ${recordId} LIMIT 1`;
    if (taken !== undefined) target = "inconsistent";
  }
  if (typeof target === "string" && entry === undefined) return target;
  const now = yield* Clock.currentTimeMillis;
  const entryId = entry?.entryId ?? `rec:${recordId}`;
  let written = 0;

  if (entry === undefined && typeof target !== "string") {
    // Made with what its payments come to; they follow in this same transaction.
    const voidedAt = target.voided ? (row?.closedAt ?? row?.updatedAt ?? now) : null;
    yield* sql`INSERT INTO kin_money_entries (org_id, entry_id, kind, scope_id, status, number,
        counterparty_id, title, currency, subtotal_minor, tax_minor, total_minor, paid_minor,
        issued_date, due_date, source_record_id, created_at, updated_at, voided_at, void_reason)
      VALUES (${orgId}, ${entryId}, ${target.kind}, ${target.scopeId}, ${target.status},
        ${target.number}, ${target.counterpartyId}, ${target.title}, ${target.currency},
        ${target.subtotal}, ${target.tax}, ${target.total}, ${target.paid}, ${target.issuedDate},
        ${target.dueDate}, ${recordId}, ${row?.createdAt ?? now}, ${row?.updatedAt ?? now},
        ${voidedAt}, ${target.voided ? VOID_IN_MONEY : null})`;
  }

  const posted = yield* sql<LedgerPaymentRow>`SELECT payment_id AS "paymentId",
      amount_minor AS "amountMinor", currency, reverses_payment_id AS "reversesPaymentId",
      reversed_by_payment_id AS "reversedByPaymentId", source_payment_id AS "sourcePaymentId"
    FROM kin_money_payments WHERE org_id = ${orgId} AND entry_id = ${entryId}`;
  const ids = new Set(posted.map((one) => one.paymentId));
  const reversed = new Set<string>();
  const reverse = Effect.fn("MoneyLedger.syncReverse")(function* (
    payment: {
      readonly paymentId: string;
      readonly amountMinor: number;
      readonly currency: string;
    },
    reversalId: string,
    at: number,
  ) {
    let id = reversalId;
    for (let n = 1; ids.has(id); n++) id = `${reversalId}:${n}`;
    ids.add(id);
    yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
        currency, paid_date, reverses_payment_id, created_at)
      VALUES (${orgId}, ${id}, ${entryId}, ${payment.amountMinor}, ${payment.currency},
        ${dayIn(at, zone)}, ${payment.paymentId}, ${at})`;
    yield* sql`UPDATE kin_money_payments SET reversed_by_payment_id = ${id}
      WHERE org_id = ${orgId} AND payment_id = ${payment.paymentId}
        AND reversed_by_payment_id IS NULL`;
    reversed.add(payment.paymentId);
    written += 1;
  });
  const standing = posted.filter(
    (one) => one.reversesPaymentId === null && one.reversedByPaymentId === null,
  );

  // Money's payments: each stands as one ledger copy of the same amount, and is reversed once
  // Money voids it or it is gone. A copy reversed while the record was out of the ledger is
  // posted again under the next free id, as is one whose amount changed.
  const live = typeof target === "string" ? [] : legacy;
  const liveSources = new Set(live.map((payment) => payment.paymentId));
  const sourceOf = (one: LedgerPaymentRow) => {
    const source = one.sourcePaymentId;
    if (source === null || liveSources.has(source)) return source;
    const base = source.replace(/:\d+$/, "");
    return liveSources.has(base) ? base : source;
  };
  const sources = new Set(posted.flatMap((one) => one.sourcePaymentId ?? []));
  const kept = new Set<LedgerPaymentRow>();
  for (const payment of live) {
    const copies = posted.filter(
      (one) => one.reversesPaymentId === null && sourceOf(one) === payment.paymentId,
    );
    const match = copies.find(
      (one) =>
        one.reversedByPaymentId === null &&
        one.amountMinor === payment.amountMinor &&
        one.currency === payment.currency,
    );
    if (payment.voidedAt !== null) {
      if (match !== undefined) yield* reverse(match, `rev:${payment.paymentId}`, payment.voidedAt);
      // One never copied is copied and reversed, so the ledger shows it paid and taken back.
      if (copies.length > 0) continue;
    } else if (match !== undefined) {
      kept.add(match);
      continue;
    }
    let n = 0;
    const suffix = () => (n === 0 ? "" : `:${n}`);
    while (
      ids.has(`pay:${payment.paymentId}${suffix()}`) ||
      sources.has(`${payment.paymentId}${suffix()}`)
    )
      n++;
    const paymentId = `pay:${payment.paymentId}${suffix()}`;
    const sourcePaymentId = `${payment.paymentId}${suffix()}`;
    ids.add(paymentId);
    sources.add(sourcePaymentId);
    yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
        currency, paid_date, method, reference, source_payment_id, created_at)
      VALUES (${orgId}, ${paymentId}, ${entryId}, ${payment.amountMinor}, ${payment.currency},
        ${payment.paidOn}, ${payment.withheld === 1 ? "withheld" : null},
        ${payment.note === "" ? null : payment.note}, ${sourcePaymentId},
        ${payment.createdAt})`;
    written += 1;
    const copied = { paymentId, amountMinor: payment.amountMinor, currency: payment.currency };
    if (payment.voidedAt === null) continue;
    yield* reverse(copied, `rev:${payment.paymentId}`, payment.voidedAt);
  }
  const settles = standing.filter((one) => one.paymentId.startsWith(`settle:${recordId}`));
  const keepSettle =
    typeof target !== "string" &&
    target.settle > 0 &&
    settles.length === 1 &&
    settles[0]!.amountMinor === target.settle &&
    settles[0]!.currency === target.currency;
  for (const one of standing) {
    const isSettle = settles.includes(one);
    if (reversed.has(one.paymentId)) continue;
    if (isSettle ? !keepSettle : !kept.has(one)) yield* reverse(one, `rev:${one.paymentId}`, now);
  }
  if (typeof target !== "string" && target.settle > 0 && !keepSettle) {
    // A settlement that changed is reversed above and posted again under the next free id.
    let n = 0;
    while (ids.has(n === 0 ? `settle:${recordId}` : `settle:${recordId}:${n}`)) n++;
    const at = row?.closedAt ?? row?.dateAt ?? row?.updatedAt ?? now;
    const paymentId = n === 0 ? `settle:${recordId}` : `settle:${recordId}:${n}`;
    ids.add(paymentId);
    yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
        currency, paid_date, reference, source_payment_id, created_at)
      VALUES (${orgId}, ${paymentId}, ${entryId}, ${target.settle}, ${target.currency},
        ${dayIn(at, zone)}, 'Settled in Money',
        ${n === 0 ? `record:${recordId}` : `record:${recordId}:${n}`}, ${at})`;
    written += 1;
  }

  if (entry !== undefined) {
    if (typeof target === "string") {
      if (entry.status !== "void" || entry.paidMinor !== 0)
        yield* sql`UPDATE kin_money_entries SET status = 'void', paid_minor = 0,
            voided_at = ${now}, void_reason = ${GONE_FROM_MONEY}, rev = rev + 1,
            updated_at = ${now}
          WHERE org_id = ${orgId} AND entry_id = ${entryId}`;
    } else if (!sameEntry(entry, target)) {
      const voidedAt = target.voided ? (row?.closedAt ?? now) : null;
      yield* sql`UPDATE kin_money_entries SET kind = ${target.kind}, scope_id = ${target.scopeId},
          status = ${target.status}, number = ${target.number},
          counterparty_id = ${target.counterpartyId}, title = ${target.title},
          currency = ${target.currency}, subtotal_minor = ${target.subtotal},
          tax_minor = ${target.tax}, total_minor = ${target.total}, paid_minor = ${target.paid},
          issued_date = ${target.issuedDate}, due_date = ${target.dueDate},
          voided_at = ${voidedAt}, void_reason = ${target.voided ? VOID_IN_MONEY : null},
          rev = rev + 1, updated_at = ${now}
        WHERE org_id = ${orgId} AND entry_id = ${entryId}`;
    }
  }
  if (typeof target === "string") return target;
  return { created: entry === undefined, payments: written } satisfies MoneySyncOutcome;
});

/**
 * `syncMoneyRecord` for each of these records, in the caller's transaction, in a few statements
 * for a chunk of new ones (an import's): one read, then their entries and settlements written
 * together. Only records the ledger already copied, or with payments, go one at a time.
 */
export const syncMoneyRecords = Effect.fn("MoneyLedger.syncRecords")(function* (
  orgId: KinOrgId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RecordRow & { readonly copied: number }>`SELECT
      r.record_id AS "recordId", r.register_id AS "registerId", r.title, r.state,
      r.party_id AS "partyId", r.due_at AS "dueAt", r.date_at AS "dateAt",
      r.amount_minor AS "amountMinor", r.currency, r.confirmed, r.fields_json AS "fieldsJson",
      r.scope_id AS "scopeId", r.created_at AS "createdAt", r.updated_at AS "updatedAt",
      r.closed_at AS "closedAt",
      EXISTS (SELECT 1 FROM kin_money_entries e WHERE e.org_id = r.org_id
          AND e.source_record_id = r.record_id)
        OR EXISTS (SELECT 1 FROM kin_record_payments p WHERE p.org_id = r.org_id
          AND p.record_id = r.record_id) AS copied
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(recordIds)}
      AND r.register_id IN ${sql.in(Object.keys(MONEY_REGISTERS))}`;
  const found = new Set(rows.map((row) => row.recordId));
  // Gone from Money (an undone import): any copy the ledger holds is voided one at a time.
  const gone = recordIds.filter((id) => !found.has(id));
  const goneCopied =
    gone.length === 0
      ? []
      : yield* sql<{ id: string }>`SELECT source_record_id AS id FROM kin_money_entries
          WHERE org_id = ${orgId} AND source_record_id IN ${sql.in(gone)}`;
  const zone = rows.length > 0 || goneCopied.length > 0 ? yield* ownerZone(orgId) : "";
  for (const { id } of goneCopied) yield* syncMoneyRecord(orgId, id, { zone });
  for (const row of rows)
    if (row.copied === 1) yield* syncMoneyRecord(orgId, row.recordId, { zone });
  const fresh = rows.flatMap((row) => {
    if (row.copied === 1) return [];
    const target = derive(row, [], zone);
    return typeof target === "string" ? [] : [{ row, target }];
  });
  if (fresh.length === 0) return;
  const numbers = [
    ...new Set(fresh.flatMap(({ target }) => (target.number === null ? [] : [target.number]))),
  ];
  const taken = new Set(
    numbers.length === 0
      ? []
      : (yield* sql<{ kind: string; number: string }>`SELECT kind, number FROM kin_money_entries
          WHERE org_id = ${orgId} AND number IN ${sql.in(numbers)} AND status <> 'void'`).map(
          (one) => `${one.kind}|${one.number}`,
        ),
  );
  const now = yield* Clock.currentTimeMillis;
  const entries = [];
  const settles = [];
  for (const { row, target } of fresh) {
    if (target.number !== null && !target.voided) {
      // As one at a time: a number another live entry of its kind holds keeps this one out.
      const key = `${target.kind}|${target.number}`;
      if (taken.has(key)) continue;
      taken.add(key);
    }
    entries.push({
      org_id: orgId,
      entry_id: `rec:${row.recordId}`,
      kind: target.kind,
      scope_id: target.scopeId,
      status: target.status,
      number: target.number,
      counterparty_id: target.counterpartyId,
      title: target.title,
      currency: target.currency,
      subtotal_minor: target.subtotal,
      tax_minor: target.tax,
      total_minor: target.total,
      paid_minor: target.paid,
      issued_date: target.issuedDate,
      due_date: target.dueDate,
      source_record_id: row.recordId,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
      voided_at: target.voided ? (row.closedAt ?? row.updatedAt) : null,
      void_reason: target.voided ? VOID_IN_MONEY : null,
    });
    if (target.settle > 0) {
      const at = row.closedAt ?? row.dateAt ?? row.updatedAt ?? now;
      settles.push({
        org_id: orgId,
        payment_id: `settle:${row.recordId}`,
        entry_id: `rec:${row.recordId}`,
        amount_minor: target.settle,
        currency: target.currency,
        paid_date: dayIn(at, zone),
        reference: "Settled in Money",
        source_payment_id: `record:${row.recordId}`,
        created_at: at,
      });
    }
  }
  if (Arr.isArrayNonEmpty(entries))
    yield* sql`INSERT INTO kin_money_entries ${sql.insert(entries)}`;
  if (Arr.isArrayNonEmpty(settles))
    yield* sql`INSERT INTO kin_money_payments ${sql.insert(settles)}`;
});
