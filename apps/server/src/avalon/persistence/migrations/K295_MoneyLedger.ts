import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The money ledger: invoices, expenses, receipts and credit notes as typed rows with exact
 * minor-unit totals, their payments as posted rows that are reversed, never edited, and each
 * document series' next number. New tables only: `avalon_records` stays what Money reads, and
 * `money/backfill.ts` copies into these without changing it. Scopes are K293's `scope_id`s.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // `paid_minor` is what active payments settle, against the total's size: an expense below zero
  // is a refund, and what came back settles it. Draft and open owe it all; void keeps what it had.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_money_entries (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('invoice', 'expense', 'receipt', 'credit_note')),
    scope_id TEXT NOT NULL DEFAULT 'owners',
    status TEXT NOT NULL
      CHECK (status IN ('draft', 'open', 'paid', 'partial', 'void', 'cancelled')),
    number TEXT CHECK (number IS NULL OR length(trim(number)) > 0),
    counterparty_id TEXT,
    title TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
    subtotal_minor INTEGER NOT NULL CHECK (typeof(subtotal_minor) = 'integer'),
    tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (typeof(tax_minor) = 'integer'),
    total_minor INTEGER NOT NULL CHECK (typeof(total_minor) = 'integer'),
    paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (typeof(paid_minor) = 'integer'),
    issued_date TEXT,
    due_date TEXT,
    source_record_id TEXT,
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    voided_at INTEGER,
    void_reason TEXT,
    PRIMARY KEY (org_id, entry_id),
    CHECK (total_minor = subtotal_minor + tax_minor),
    CHECK (kind = 'expense' OR (subtotal_minor >= 0 AND tax_minor >= 0)),
    CHECK (paid_minor >= 0 AND paid_minor <= abs(total_minor)),
    CHECK (status NOT IN ('draft', 'open') OR paid_minor = 0),
    CHECK (status <> 'partial' OR (paid_minor > 0 AND paid_minor < abs(total_minor))),
    CHECK (status <> 'paid' OR paid_minor = abs(total_minor)),
    CHECK ((status = 'void') = (voided_at IS NOT NULL))
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_money_entries_scope
    ON avalon_money_entries (org_id, scope_id, kind, status)`;
  // A void number may stand again only by hand; `avalon_money_sequences` never hands one out twice.
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_money_entries_number
    ON avalon_money_entries (org_id, kind, number) WHERE number IS NOT NULL AND status <> 'void'`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_money_entries_source
    ON avalon_money_entries (org_id, source_record_id) WHERE source_record_id IS NOT NULL`;
  // A reversal is its own row naming what it reverses; the reversed row only gains that link.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_money_payments (
    org_id TEXT NOT NULL,
    payment_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    amount_minor INTEGER NOT NULL
      CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0),
    currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
    paid_date TEXT NOT NULL,
    method TEXT,
    reference TEXT,
    reverses_payment_id TEXT,
    reversed_by_payment_id TEXT,
    source_payment_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, payment_id),
    CHECK (reverses_payment_id IS NULL OR reversed_by_payment_id IS NULL),
    FOREIGN KEY (org_id, entry_id) REFERENCES avalon_money_entries(org_id, entry_id)
      ON DELETE CASCADE
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_money_payments_entry
    ON avalon_money_payments (org_id, entry_id)`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_money_payments_reverses
    ON avalon_money_payments (org_id, reverses_payment_id) WHERE reverses_payment_id IS NOT NULL`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_money_payments_source
    ON avalon_money_payments (org_id, source_payment_id) WHERE source_payment_id IS NOT NULL`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_money_payments_posted
    BEFORE UPDATE ON avalon_money_payments
    WHEN NOT (OLD.reversed_by_payment_id IS NULL AND NEW.reversed_by_payment_id IS NOT NULL
      AND NEW.org_id = OLD.org_id AND NEW.payment_id = OLD.payment_id
      AND NEW.entry_id = OLD.entry_id AND NEW.amount_minor = OLD.amount_minor
      AND NEW.currency = OLD.currency AND NEW.paid_date = OLD.paid_date
      AND NEW.method IS OLD.method AND NEW.reference IS OLD.reference
      AND NEW.reverses_payment_id IS OLD.reverses_payment_id
      AND NEW.source_payment_id IS OLD.source_payment_id AND NEW.created_at = OLD.created_at)
    BEGIN SELECT RAISE(ABORT, 'a posted payment is reversed, never changed'); END`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_money_sequences (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('invoice', 'expense', 'receipt', 'credit_note')),
    prefix TEXT NOT NULL,
    next_value INTEGER NOT NULL CHECK (next_value >= 1),
    PRIMARY KEY (org_id, kind, prefix)
  ) WITHOUT ROWID`;
});
