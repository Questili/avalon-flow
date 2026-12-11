import {
  KIN_SCOPE_OWNERS,
  KinChatError,
  isCalendarDay,
  isKinCurrency,
  type KinOrgId,
  type KinScopeId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

// The money ledger (K295): typed entries with exact minor-unit totals, and payments that are
// posted once and reversed by a row of their own, never edited. `paid_minor` moves only with a
// payment or its reversal, in the same transaction. Every call names the scopes the caller may
// use; an entry outside them reads as missing.

const MONEY_KINDS = ["invoice", "expense", "receipt", "credit_note"] as const;
export type MoneyKind = (typeof MONEY_KINDS)[number];
export type MoneyStatus = "draft" | "open" | "paid" | "partial" | "void" | "cancelled";

export interface MoneyEntry {
  readonly entryId: string;
  readonly kind: MoneyKind;
  readonly scopeId: KinScopeId;
  readonly status: MoneyStatus;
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
  readonly sourceRecordId: string | null;
  readonly rev: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
}

export interface MoneyPayment {
  readonly paymentId: string;
  readonly entryId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paidDate: string;
  readonly method: string | null;
  readonly reference: string | null;
  readonly reversesPaymentId: string | null;
  readonly reversedByPaymentId: string | null;
  readonly sourcePaymentId: string | null;
  readonly createdAt: number;
}

export interface MoneyCurrencySummary {
  readonly currency: string;
  readonly kind: MoneyKind;
  readonly entries: number;
  readonly totalMinor: number;
  readonly paidMinor: number;
  readonly outstandingMinor: number;
}

type Admitted = ReadonlySet<KinScopeId>;
type LedgerError = KinChatError | SqlError;

export interface CreateEntryInput {
  readonly orgId: KinOrgId;
  readonly entryId: string;
  readonly kind: MoneyKind;
  /** The entry's scope; the owners' when not given, the narrowest a money entry has. */
  readonly scopeId?: KinScopeId;
  readonly title: string;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly taxMinor?: number;
  readonly counterpartyId?: string | null;
  readonly issuedDate?: string | null;
  readonly dueDate?: string | null;
  /** A number as given, or the next one in `prefix`'s series. */
  readonly number?: string | { readonly prefix: string };
  readonly admitted: Admitted;
}

export interface DraftPatch {
  readonly title?: string;
  readonly currency?: string;
  readonly subtotalMinor?: number;
  readonly taxMinor?: number;
  readonly counterpartyId?: string | null;
  readonly issuedDate?: string | null;
  readonly dueDate?: string | null;
  readonly number?: string | null;
}

export interface RecordPaymentInput {
  readonly orgId: KinOrgId;
  readonly entryId: string;
  /** The retry key: the same payment again returns what it recorded. */
  readonly paymentId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paidDate: string;
  readonly method?: string | null;
  readonly reference?: string | null;
  readonly admitted: Admitted;
}

export interface ReversePaymentInput {
  readonly orgId: KinOrgId;
  readonly paymentId: string;
  /** The reversal's own id, and its retry key. */
  readonly reversalId: string;
  readonly reversedDate: string;
  readonly reference?: string | null;
  readonly admitted: Admitted;
}

/** Entries `listEntries` returns at most. */
const MONEY_LIST_LIMIT = 500;
/** Payments `listPayments` returns at most for one entry. */
const MONEY_PAYMENTS_LIMIT = 500;
/** Rows `summaryByCurrency` returns at most: one per currency and kind. */
const MONEY_SUMMARY_LIMIT = 200;
/** Series numbers skipped past ones already given by hand before refusing. */
const NUMBER_ATTEMPTS = 50;
const NUMBER_WIDTH = 3;
/** Longest digit suffix read as a series number: past it an integer may not stay exact. */
const MAX_SUFFIX_DIGITS = 15;

const notFound = new KinChatError({ reason: "not_found", message: "No such money entry." });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const conflict = (message: string) => new KinChatError({ reason: "conflict", message });

const isKind = (kind: string): kind is MoneyKind =>
  (MONEY_KINDS as ReadonlyArray<string>).includes(kind);

/** Why amounts can't stand together, or undefined. Only an expense goes below zero, as a refund. */
const amountRefusal = (kind: MoneyKind, currency: string, subtotal: number, tax: number) => {
  if (!isKinCurrency(currency)) return `${currency.slice(0, 8)} is not a currency code.`;
  if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(tax))
    return "Amounts are whole minor units.";
  if (!Number.isSafeInteger(subtotal + tax)) return "That total is out of range.";
  if (kind !== "expense" && (subtotal < 0 || tax < 0))
    return "Only an expense goes below zero, as a refund.";
  return undefined;
};
const dayRefusal = (...days: ReadonlyArray<string | null | undefined>) =>
  days.some((day) => day != null && !isCalendarDay(day))
    ? "Dates are real YYYY-MM-DD days."
    : undefined;

export class MoneyLedger extends Context.Service<
  MoneyLedger,
  {
    readonly createEntry: (input: CreateEntryInput) => Effect.Effect<MoneyEntry, LedgerError>;
    /** Changes a draft; `expectedRev` must be its current revision. Posted entries stay as posted. */
    readonly updateDraft: (input: {
      readonly orgId: KinOrgId;
      readonly entryId: string;
      readonly expectedRev: number;
      readonly patch: DraftPatch;
      readonly admitted: Admitted;
    }) => Effect.Effect<MoneyEntry, LedgerError>;
    /** Draft to open: it is owed from now, and its amounts no longer change. */
    readonly postEntry: (input: {
      readonly orgId: KinOrgId;
      readonly entryId: string;
      readonly expectedRev?: number;
      readonly admitted: Admitted;
    }) => Effect.Effect<MoneyEntry, LedgerError>;
    readonly recordPayment: (
      input: RecordPaymentInput,
    ) => Effect.Effect<{ readonly entry: MoneyEntry; readonly payment: MoneyPayment }, LedgerError>;
    /** Posts a reversal of a payment and takes its amount off what was paid; once per payment. */
    readonly reversePayment: (
      input: ReversePaymentInput,
    ) => Effect.Effect<
      { readonly entry: MoneyEntry; readonly reversal: MoneyPayment },
      LedgerError
    >;
    /**
     * Voids a draft, open, or paid zero-total entry; one with payments standing has them
     * reversed first.
     */
    readonly voidEntry: (input: {
      readonly orgId: KinOrgId;
      readonly entryId: string;
      readonly reason: string;
      readonly expectedRev?: number;
      readonly admitted: Admitted;
    }) => Effect.Effect<MoneyEntry, LedgerError>;
    readonly getEntry: (
      orgId: KinOrgId,
      entryId: string,
      admitted: Admitted,
    ) => Effect.Effect<MoneyEntry | undefined, SqlError>;
    /** Newest first, at most `MONEY_LIST_LIMIT`. */
    readonly listEntries: (
      orgId: KinOrgId,
      admitted: Admitted,
      filter?: {
        readonly kind?: MoneyKind;
        readonly status?: MoneyStatus;
        readonly limit?: number;
      },
    ) => Effect.Effect<ReadonlyArray<MoneyEntry>, SqlError>;
    /** An entry's payments and reversals in the order they were posted. */
    readonly listPayments: (
      orgId: KinOrgId,
      entryId: string,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MoneyPayment>, LedgerError>;
    /** Posted entries' totals per currency and kind; drafts and void ones count nowhere. */
    readonly summaryByCurrency: (
      orgId: KinOrgId,
      admitted: Admitted,
      filter?: { readonly kind?: MoneyKind },
    ) => Effect.Effect<ReadonlyArray<MoneyCurrencySummary>, SqlError>;
  }
>()("t3/kin/money/MoneyLedger") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const entryColumns = sql`entry_id AS "entryId", kind, scope_id AS "scopeId", status, number,
    counterparty_id AS "counterpartyId", title, currency, subtotal_minor AS "subtotalMinor",
    tax_minor AS "taxMinor", total_minor AS "totalMinor", paid_minor AS "paidMinor",
    issued_date AS "issuedDate", due_date AS "dueDate", source_record_id AS "sourceRecordId", rev,
    created_at AS "createdAt", updated_at AS "updatedAt", voided_at AS "voidedAt",
    void_reason AS "voidReason"`;
  const paymentColumns = sql`payment_id AS "paymentId", entry_id AS "entryId",
    amount_minor AS "amountMinor", currency, paid_date AS "paidDate", method, reference,
    reverses_payment_id AS "reversesPaymentId", reversed_by_payment_id AS "reversedByPaymentId",
    source_payment_id AS "sourcePaymentId", created_at AS "createdAt"`;
  const inAdmitted = (admitted: Admitted) => sql.in([...admitted]);

  const getEntry = Effect.fn("MoneyLedger.getEntry")(function* (
    orgId: KinOrgId,
    entryId: string,
    admitted: Admitted,
  ) {
    if (admitted.size === 0) return undefined;
    const [row] = yield* sql<MoneyEntry>`SELECT ${entryColumns} FROM kin_money_entries
      WHERE org_id = ${orgId} AND entry_id = ${entryId} AND scope_id IN ${inAdmitted(admitted)}`;
    return row;
  });
  const requireEntry = (orgId: KinOrgId, entryId: string, admitted: Admitted) =>
    getEntry(orgId, entryId, admitted).pipe(
      Effect.filterOrFail(
        (entry): entry is MoneyEntry => entry !== undefined,
        () => notFound,
      ),
    );
  const readPayment = (orgId: KinOrgId, paymentId: string) =>
    sql<MoneyPayment>`SELECT ${paymentColumns} FROM kin_money_payments
      WHERE org_id = ${orgId} AND payment_id = ${paymentId}`.pipe(Effect.map(([row]) => row));

  const numberTaken = (orgId: KinOrgId, kind: MoneyKind, number: string, except?: string) =>
    sql`SELECT 1 FROM kin_money_entries WHERE org_id = ${orgId} AND kind = ${kind}
      AND number = ${number} AND status <> 'void' AND entry_id IS NOT ${except ?? null}
      LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));

  // The series only moves forward, so a number it gave out, void or not, never comes again. It
  // starts past the highest number already in the series (copied or given by hand, void or not),
  // so a long run of them is jumped in one step; only digit suffixes short enough to stay exact
  // count.
  const nextNumber = Effect.fn("MoneyLedger.nextNumber")(function* (
    orgId: KinOrgId,
    kind: MoneyKind,
    prefix: string,
  ) {
    const [highest] = yield* sql<{ top: number | null }>`SELECT
        MAX(CAST(substr(number, length(${prefix}) + 1) AS INTEGER)) AS top
      FROM kin_money_entries
      WHERE org_id = ${orgId} AND kind = ${kind}
        AND substr(number, 1, length(${prefix})) = ${prefix}
        AND length(number) - length(${prefix}) BETWEEN 1 AND ${MAX_SUFFIX_DIGITS}
        AND substr(number, length(${prefix}) + 1) NOT GLOB '*[^0-9]*'`;
    const floor = (highest?.top ?? 0) + 1;
    for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt++) {
      const [row] = yield* sql<{ value: number }>`INSERT INTO kin_money_sequences
          (org_id, kind, prefix, next_value) VALUES (${orgId}, ${kind}, ${prefix}, ${floor + 1})
        ON CONFLICT (org_id, kind, prefix) DO UPDATE
          SET next_value = max(next_value, ${floor}) + 1
        RETURNING next_value - 1 AS value`;
      if (row === undefined) break;
      const number = `${prefix}${String(row.value).padStart(NUMBER_WIDTH, "0")}`;
      const [used] = yield* sql`SELECT 1 FROM kin_money_entries WHERE org_id = ${orgId}
        AND kind = ${kind} AND number = ${number} LIMIT 1`;
      if (used === undefined) return number;
    }
    return yield* conflict(`No free number in the ${prefix.slice(0, 20)} series.`);
  });

  const createEntry = Effect.fn("MoneyLedger.createEntry")(function* (input: CreateEntryInput) {
    const scopeId = input.scopeId ?? KIN_SCOPE_OWNERS;
    if (!input.admitted.has(scopeId)) return yield* notFound;
    if (!isKind(input.kind)) return yield* invalid("That is not a kind of money entry.");
    const tax = input.taxMinor ?? 0;
    const refusal =
      amountRefusal(input.kind, input.currency, input.subtotalMinor, tax) ??
      dayRefusal(input.issuedDate, input.dueDate);
    if (refusal !== undefined) return yield* invalid(refusal);
    const title = input.title.trim();
    if (title === "") return yield* invalid("A money entry has a title.");
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [earlier] = yield* sql<MoneyEntry>`SELECT ${entryColumns} FROM kin_money_entries
          WHERE org_id = ${input.orgId} AND entry_id = ${input.entryId}`;
        if (earlier !== undefined) {
          if (!input.admitted.has(earlier.scopeId)) return yield* notFound;
          const same =
            earlier.kind === input.kind &&
            earlier.scopeId === scopeId &&
            earlier.title === title &&
            earlier.currency === input.currency &&
            earlier.subtotalMinor === input.subtotalMinor &&
            earlier.taxMinor === tax &&
            earlier.counterpartyId === (input.counterpartyId ?? null) &&
            earlier.issuedDate === (input.issuedDate ?? null) &&
            earlier.dueDate === (input.dueDate ?? null) &&
            (input.number === undefined
              ? earlier.number === null
              : typeof input.number === "string"
                ? earlier.number === (input.number.trim() || null)
                : earlier.number !== null && earlier.number.startsWith(input.number.prefix));
          if (!same) return yield* conflict("That entry id already holds a different entry.");
          return earlier;
        }
        let number: string | null = null;
        if (typeof input.number === "string") {
          number = input.number.trim() || null;
          if (number !== null && (yield* numberTaken(input.orgId, input.kind, number)))
            return yield* conflict(`${number.slice(0, 40)} is already taken.`);
        } else if (input.number !== undefined)
          number = yield* nextNumber(input.orgId, input.kind, input.number.prefix);
        const now = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO kin_money_entries (org_id, entry_id, kind, scope_id, status, number,
            counterparty_id, title, currency, subtotal_minor, tax_minor, total_minor, issued_date,
            due_date, created_at, updated_at)
          VALUES (${input.orgId}, ${input.entryId}, ${input.kind}, ${scopeId}, 'draft', ${number},
            ${input.counterpartyId ?? null}, ${title}, ${input.currency}, ${input.subtotalMinor},
            ${tax}, ${input.subtotalMinor + tax}, ${input.issuedDate ?? null},
            ${input.dueDate ?? null}, ${now}, ${now})`;
        return yield* requireEntry(input.orgId, input.entryId, input.admitted);
      }),
    );
  });

  /** Why a write to `entry` at `expectedRev` can't go ahead, checked after it matched nothing. */
  const staleOr = (entry: MoneyEntry, expectedRev: number | undefined, wanted: string) =>
    expectedRev !== undefined && entry.rev !== expectedRev
      ? conflict("That entry changed since it was read.")
      : invalid(wanted);

  const updateDraft = Effect.fn("MoneyLedger.updateDraft")(function* (input: {
    readonly orgId: KinOrgId;
    readonly entryId: string;
    readonly expectedRev: number;
    readonly patch: DraftPatch;
    readonly admitted: Admitted;
  }) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const entry = yield* requireEntry(input.orgId, input.entryId, input.admitted);
        if (entry.status !== "draft")
          return yield* invalid("Only a draft changes; a posted entry is voided and made again.");
        if (entry.rev !== input.expectedRev)
          return yield* conflict("That entry changed since it was read.");
        const { patch } = input;
        const currency = patch.currency ?? entry.currency;
        const subtotal = patch.subtotalMinor ?? entry.subtotalMinor;
        const tax = patch.taxMinor ?? entry.taxMinor;
        const issued = patch.issuedDate === undefined ? entry.issuedDate : patch.issuedDate;
        const due = patch.dueDate === undefined ? entry.dueDate : patch.dueDate;
        const refusal =
          amountRefusal(entry.kind, currency, subtotal, tax) ?? dayRefusal(issued, due);
        if (refusal !== undefined) return yield* invalid(refusal);
        const title = patch.title === undefined ? entry.title : patch.title.trim();
        if (title === "") return yield* invalid("A money entry has a title.");
        const number = patch.number === undefined ? entry.number : patch.number?.trim() || null;
        if (
          number !== null &&
          number !== entry.number &&
          (yield* numberTaken(input.orgId, entry.kind, number, entry.entryId))
        )
          return yield* conflict(`${number.slice(0, 40)} is already taken.`);
        const counterparty =
          patch.counterpartyId === undefined ? entry.counterpartyId : patch.counterpartyId;
        const now = yield* Clock.currentTimeMillis;
        const changed = yield* sql`UPDATE kin_money_entries SET title = ${title},
            currency = ${currency}, subtotal_minor = ${subtotal}, tax_minor = ${tax},
            total_minor = ${subtotal + tax}, counterparty_id = ${counterparty},
            issued_date = ${issued}, due_date = ${due}, number = ${number}, rev = rev + 1,
            updated_at = ${now}
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId} AND status = 'draft'
            AND rev = ${input.expectedRev}
          RETURNING 1`;
        if (changed.length === 0) return yield* conflict("That entry changed since it was read.");
        return yield* requireEntry(input.orgId, entry.entryId, input.admitted);
      }),
    );
  });

  const postEntry = Effect.fn("MoneyLedger.postEntry")(function* (input: {
    readonly orgId: KinOrgId;
    readonly entryId: string;
    readonly expectedRev?: number;
    readonly admitted: Admitted;
  }) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const entry = yield* requireEntry(input.orgId, input.entryId, input.admitted);
        if (entry.status === "open" && input.expectedRev === undefined) return entry;
        const now = yield* Clock.currentTimeMillis;
        const changed = yield* sql`UPDATE kin_money_entries SET status = 'open', rev = rev + 1,
            updated_at = ${now}
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId} AND status = 'draft'
            AND rev = ${input.expectedRev ?? entry.rev}
          RETURNING 1`;
        if (changed.length === 0)
          return yield* staleOr(entry, input.expectedRev, "Only a draft is posted.");
        return yield* requireEntry(input.orgId, entry.entryId, input.admitted);
      }),
    );
  });

  const recordPayment = Effect.fn("MoneyLedger.recordPayment")(function* (
    input: RecordPaymentInput,
  ) {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
      return yield* invalid("A payment is a whole number of minor units above zero.");
    const refusal = dayRefusal(input.paidDate);
    if (refusal !== undefined) return yield* invalid(refusal);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const entry = yield* requireEntry(input.orgId, input.entryId, input.admitted);
        const earlier = yield* readPayment(input.orgId, input.paymentId);
        if (earlier !== undefined) {
          const same =
            earlier.entryId === entry.entryId &&
            earlier.reversesPaymentId === null &&
            earlier.amountMinor === input.amountMinor &&
            earlier.currency === input.currency &&
            earlier.paidDate === input.paidDate;
          if (!same)
            return yield* conflict("That payment id already recorded a different payment.");
          return { entry, payment: earlier };
        }
        if (entry.status === "draft")
          return yield* invalid("Post the entry before it takes payments.");
        if (entry.status === "void" || entry.status === "cancelled")
          return yield* invalid("A void or cancelled entry takes no payments.");
        if (input.currency !== entry.currency)
          return yield* invalid(`This entry is in ${entry.currency}; pay it in ${entry.currency}.`);
        const owed = Math.abs(entry.totalMinor) - entry.paidMinor;
        if (input.amountMinor > owed)
          return yield* invalid(`That is more than the ${owed} minor units still owed.`);
        const now = yield* Clock.currentTimeMillis;
        // The guard is the invariant itself, so a payment that raced this one can't overpay.
        const settled = yield* sql`UPDATE kin_money_entries SET
            paid_minor = paid_minor + ${input.amountMinor},
            status = CASE WHEN paid_minor + ${input.amountMinor} = abs(total_minor) THEN 'paid'
              ELSE 'partial' END,
            rev = rev + 1, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId}
            AND status IN ('open', 'partial')
            AND paid_minor + ${input.amountMinor} <= abs(total_minor)
          RETURNING 1`;
        if (settled.length === 0) return yield* conflict("That entry changed since it was read.");
        yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
            currency, paid_date, method, reference, created_at)
          VALUES (${input.orgId}, ${input.paymentId}, ${entry.entryId}, ${input.amountMinor},
            ${input.currency}, ${input.paidDate}, ${input.method ?? null},
            ${input.reference ?? null}, ${now})`;
        const payment = yield* readPayment(input.orgId, input.paymentId);
        if (payment === undefined) return yield* notFound;
        return {
          entry: yield* requireEntry(input.orgId, entry.entryId, input.admitted),
          payment,
        };
      }),
    );
  });

  const reversePayment = Effect.fn("MoneyLedger.reversePayment")(function* (
    input: ReversePaymentInput,
  ) {
    const refusal = dayRefusal(input.reversedDate);
    if (refusal !== undefined) return yield* invalid(refusal);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const payment = yield* readPayment(input.orgId, input.paymentId);
        if (payment === undefined) return yield* notFound;
        const entry = yield* requireEntry(input.orgId, payment.entryId, input.admitted);
        if (payment.reversesPaymentId !== null)
          return yield* invalid("A reversal isn't reversed; record the payment again instead.");
        if (payment.reversedByPaymentId !== null) {
          const reversal =
            payment.reversedByPaymentId === input.reversalId
              ? yield* readPayment(input.orgId, input.reversalId)
              : undefined;
          if (reversal === undefined) return yield* invalid("That payment is already reversed.");
          if (reversal.paidDate !== input.reversedDate)
            return yield* conflict("That reversal id already reversed it on another day.");
          return { entry, reversal };
        }
        if ((yield* readPayment(input.orgId, input.reversalId)) !== undefined)
          return yield* conflict("That reversal id is already a payment.");
        const now = yield* Clock.currentTimeMillis;
        const restored = yield* sql`UPDATE kin_money_entries SET
            paid_minor = paid_minor - ${payment.amountMinor},
            status = CASE WHEN status = 'void' THEN 'void'
              WHEN paid_minor - ${payment.amountMinor} = 0 THEN 'open' ELSE 'partial' END,
            rev = rev + 1, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId}
            AND status IN ('paid', 'partial', 'void') AND paid_minor >= ${payment.amountMinor}
          RETURNING 1`;
        if (restored.length === 0) return yield* conflict("That entry changed since it was read.");
        yield* sql`INSERT INTO kin_money_payments (org_id, payment_id, entry_id, amount_minor,
            currency, paid_date, reference, reverses_payment_id, created_at)
          VALUES (${input.orgId}, ${input.reversalId}, ${entry.entryId}, ${payment.amountMinor},
            ${payment.currency}, ${input.reversedDate}, ${input.reference ?? null},
            ${payment.paymentId}, ${now})`;
        const linked = yield* sql`UPDATE kin_money_payments
          SET reversed_by_payment_id = ${input.reversalId}
          WHERE org_id = ${input.orgId} AND payment_id = ${payment.paymentId}
            AND reversed_by_payment_id IS NULL
          RETURNING 1`;
        if (linked.length === 0) return yield* invalid("That payment is already reversed.");
        const reversal = yield* readPayment(input.orgId, input.reversalId);
        if (reversal === undefined) return yield* notFound;
        return {
          entry: yield* requireEntry(input.orgId, entry.entryId, input.admitted),
          reversal,
        };
      }),
    );
  });

  const voidEntry = Effect.fn("MoneyLedger.voidEntry")(function* (input: {
    readonly orgId: KinOrgId;
    readonly entryId: string;
    readonly reason: string;
    readonly expectedRev?: number;
    readonly admitted: Admitted;
  }) {
    const reason = input.reason.trim();
    if (reason === "") return yield* invalid("Say why the entry is void.");
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const entry = yield* requireEntry(input.orgId, input.entryId, input.admitted);
        if (entry.status === "void" && input.expectedRev === undefined) return entry;
        const [standing] = yield* sql`SELECT 1 FROM kin_money_payments
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId}
            AND reverses_payment_id IS NULL AND reversed_by_payment_id IS NULL
          LIMIT 1`;
        if (standing !== undefined || entry.paidMinor > 0)
          return yield* invalid("Reverse this entry's payments before voiding it.");
        const now = yield* Clock.currentTimeMillis;
        const changed = yield* sql`UPDATE kin_money_entries SET status = 'void',
            voided_at = ${now}, void_reason = ${reason}, rev = rev + 1, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND entry_id = ${entry.entryId}
            AND (status IN ('draft', 'open')
              OR (status = 'paid' AND total_minor = 0 AND paid_minor = 0))
            AND rev = ${input.expectedRev ?? entry.rev}
          RETURNING 1`;
        if (changed.length === 0)
          return yield* staleOr(
            entry,
            input.expectedRev,
            "Only a draft, open or zero entry is voided.",
          );
        return yield* requireEntry(input.orgId, entry.entryId, input.admitted);
      }),
    );
  });

  const listEntries = Effect.fn("MoneyLedger.listEntries")(function* (
    orgId: KinOrgId,
    admitted: Admitted,
    filter: {
      readonly kind?: MoneyKind;
      readonly status?: MoneyStatus;
      readonly limit?: number;
    } = {},
  ) {
    if (admitted.size === 0) return [];
    const asked =
      filter.limit !== undefined && Number.isFinite(filter.limit) ? filter.limit : MONEY_LIST_LIMIT;
    const limit = Math.max(1, Math.min(Math.trunc(asked), MONEY_LIST_LIMIT));
    return yield* sql<MoneyEntry>`SELECT ${entryColumns} FROM kin_money_entries
      WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        ${filter.kind === undefined ? sql`` : sql`AND kind = ${filter.kind}`}
        ${filter.status === undefined ? sql`` : sql`AND status = ${filter.status}`}
      ORDER BY created_at DESC, entry_id LIMIT ${limit}`;
  });

  const listPayments = Effect.fn("MoneyLedger.listPayments")(function* (
    orgId: KinOrgId,
    entryId: string,
    admitted: Admitted,
  ) {
    yield* requireEntry(orgId, entryId, admitted);
    return yield* sql<MoneyPayment>`SELECT ${paymentColumns} FROM kin_money_payments
      WHERE org_id = ${orgId} AND entry_id = ${entryId}
      ORDER BY created_at, payment_id LIMIT ${MONEY_PAYMENTS_LIMIT}`;
  });

  const summaryByCurrency = Effect.fn("MoneyLedger.summaryByCurrency")(function* (
    orgId: KinOrgId,
    admitted: Admitted,
    filter: { readonly kind?: MoneyKind } = {},
  ) {
    if (admitted.size === 0) return [];
    // A refund's paid and outstanding carry its sign, so total = paid + outstanding on every row.
    const signedPaid = sql`CASE WHEN total_minor < 0 THEN -paid_minor ELSE paid_minor END`;
    return yield* sql<MoneyCurrencySummary>`SELECT currency, kind, COUNT(*) AS entries,
        SUM(total_minor) AS "totalMinor", SUM(${signedPaid}) AS "paidMinor",
        SUM(total_minor - ${signedPaid}) AS "outstandingMinor"
      FROM kin_money_entries
      WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        AND status IN ('open', 'partial', 'paid')
        ${filter.kind === undefined ? sql`` : sql`AND kind = ${filter.kind}`}
      GROUP BY currency, kind ORDER BY currency, kind LIMIT ${MONEY_SUMMARY_LIMIT}`;
  });

  return MoneyLedger.of({
    createEntry,
    updateDraft,
    postEntry,
    recordPayment,
    reversePayment,
    voidEntry,
    getEntry,
    listEntries,
    listPayments,
    summaryByCurrency,
  });
});

export const layer = Layer.effect(MoneyLedger, make);
