import { assert, describe, it } from "@effect/vitest";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  type KinChatError,
  KinOrgId,
  type KinScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { backfillMoneyLedger } from "./backfill.ts";
import * as MoneyLedger from "./MoneyLedger.ts";

const ORG = KinOrgId.make("org-larkspur");
const OWNERS = new Set<KinScopeId>([KIN_SCOPE_OWNERS]);
const BOTH = new Set<KinScopeId>([KIN_SCOPE_OWNERS, KIN_SCOPE_COMPANY]);

const withLedger = <A, E>(
  body: Effect.Effect<A, E, MoneyLedger.MoneyLedger | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
      VALUES (${ORG}, 'Larkspur Studio', '2027-01-15T00:00:00.000Z')`;
    return yield* body;
  }).pipe(Effect.provide(MoneyLedger.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))));

const refusal = <A, R>(effect: Effect.Effect<A, KinChatError | SqlError, R>) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => (error._tag === "KinChatError" ? error.reason : error._tag)),
  );

/** An open invoice of ₹1,180.00: ₹1,000.00 and ₹180.00 tax. */
const openInvoice = (entryId: string, scopeId?: KinScopeId) =>
  Effect.gen(function* () {
    const ledger = yield* MoneyLedger.MoneyLedger;
    yield* ledger.createEntry({
      orgId: ORG,
      entryId,
      kind: "invoice",
      ...(scopeId === undefined ? {} : { scopeId }),
      title: "Studio retainer",
      currency: "INR",
      subtotalMinor: 1000_00,
      taxMinor: 180_00,
      admitted: BOTH,
    });
    return yield* ledger.postEntry({ orgId: ORG, entryId, admitted: BOTH });
  });

const pay = (entryId: string, paymentId: string, amountMinor: number, currency = "INR") =>
  Effect.flatMap(Effect.service(MoneyLedger.MoneyLedger), (ledger) =>
    ledger.recordPayment({
      orgId: ORG,
      entryId,
      paymentId,
      amountMinor,
      currency,
      paidDate: "2027-01-20",
      admitted: OWNERS,
    }),
  );

/** Money's own registers, which its records sit in. */
const moneyRegisters = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const [id, prefix] of [
    ["invoices", "INV"],
    ["expenses", "EXP"],
    ["receipts", "RCT"],
  ])
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${ORG}, ${id}, ${id}, ${prefix}, 1)`;
});

/** A Money record as Money keeps it, for the backfill to copy. */
const record = (
  recordId: string,
  registerId: string,
  state: string,
  amount: number | null,
  fields: string,
  more: { currency?: string; confirmed?: number; scope?: string } = {},
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state,
        owner_kind, owner_id, amount_minor, currency, confirmed, fields_json, scope_id,
        created_by_kind, origin_key, created_at, updated_at, date_at, closed_at)
      VALUES (${ORG}, ${recordId}, ${registerId}, ${recordId}, ${`Entry ${recordId}`},
        ${state}, 'person', 'owner', ${amount}, ${more.currency ?? "INR"},
        ${more.confirmed ?? 1}, ${fields}, ${more.scope ?? null}, 'person', ${recordId},
        1000, 2000, 1800000000000, ${state === "done" || state === "dropped" ? 3000 : null})`,
  );

const payment = (paymentId: string, recordId: string, minor: number, voidedAt?: number) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO kin_record_payments (org_id, payment_id, record_id, amount_minor,
        currency, paid_on, origin_key, created_at, created_by_kind, voided_at)
      VALUES (${ORG}, ${paymentId}, ${recordId}, ${minor}, 'INR', '2027-01-10',
        ${paymentId}, 1500, 'person', ${voidedAt ?? null})`,
  );

const expense = (entryId: string, subtotalMinor: number) =>
  Effect.gen(function* () {
    const ledger = yield* MoneyLedger.MoneyLedger;
    yield* ledger.createEntry({
      orgId: ORG,
      entryId,
      kind: "expense",
      title: entryId,
      currency: "INR",
      subtotalMinor,
      admitted: OWNERS,
    });
    return yield* ledger.postEntry({ orgId: ORG, entryId, admitted: OWNERS });
  });

describe("MoneyLedger", () => {
  it.effect("a posted entry stays as posted, and a stale revision is refused", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        const draft = yield* ledger.createEntry({
          orgId: ORG,
          entryId: "E-1",
          kind: "invoice",
          title: "Studio retainer",
          currency: "INR",
          subtotalMinor: 1000_00,
          admitted: OWNERS,
        });
        assert.include(draft, { status: "draft", scopeId: KIN_SCOPE_OWNERS, totalMinor: 1000_00 });
        const edited = yield* ledger.updateDraft({
          orgId: ORG,
          entryId: "E-1",
          expectedRev: 1,
          patch: { taxMinor: 180_00 },
          admitted: OWNERS,
        });
        assert.include(edited, { rev: 2, totalMinor: 1180_00 });
        const stale = { orgId: ORG, entryId: "E-1", expectedRev: 1, admitted: OWNERS };
        assert.strictEqual(
          yield* refusal(ledger.updateDraft({ ...stale, patch: { title: "Retainer" } })),
          "conflict",
        );
        assert.strictEqual(yield* refusal(ledger.postEntry(stale)), "conflict");
        yield* ledger.postEntry({ ...stale, expectedRev: 2 });
        assert.strictEqual(
          yield* refusal(
            ledger.updateDraft({ ...stale, expectedRev: 3, patch: { subtotalMinor: 1 } }),
          ),
          "invalid_state",
        );
        yield* pay("E-1", "P-1", 1180_00);
        assert.strictEqual(
          yield* refusal(ledger.updateDraft({ ...stale, expectedRev: 4, patch: { title: "x" } })),
          "invalid_state",
        );
        // Fractions of a minor unit, a made-up currency and a negative invoice never go in.
        for (const bad of [
          { subtotalMinor: 10.5, currency: "INR" },
          { subtotalMinor: 100, currency: "RUP" },
          { subtotalMinor: -100, currency: "INR" },
        ])
          assert.strictEqual(
            yield* refusal(
              ledger.createEntry({
                orgId: ORG,
                entryId: "E-bad",
                kind: "invoice",
                title: "Bad",
                admitted: OWNERS,
                ...bad,
              }),
            ),
            "invalid_state",
          );
      }),
    ),
  );

  it.effect("payments settle exactly: no overpaying, no other currency, no draft or void", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* ledger.createEntry({
          orgId: ORG,
          entryId: "E-draft",
          kind: "invoice",
          title: "Draft",
          currency: "INR",
          subtotalMinor: 100,
          admitted: OWNERS,
        });
        assert.strictEqual(yield* refusal(pay("E-draft", "P-0", 50)), "invalid_state");
        yield* openInvoice("E-1");
        assert.strictEqual(yield* refusal(pay("E-1", "P-usd", 100, "USD")), "invalid_state");
        assert.strictEqual(yield* refusal(pay("E-1", "P-big", 1180_01)), "invalid_state");
        const first = yield* pay("E-1", "P-1", 180_00);
        assert.include(first.entry, { status: "partial", paidMinor: 180_00 });
        // The same payment again is what it recorded; another under its id is refused.
        assert.deepStrictEqual((yield* pay("E-1", "P-1", 180_00)).payment, first.payment);
        assert.strictEqual(yield* refusal(pay("E-1", "P-1", 1_00)), "conflict");
        assert.strictEqual(yield* refusal(pay("E-1", "P-2", 1000_01)), "invalid_state");
        const settled = yield* pay("E-1", "P-2", 1000_00);
        assert.include(settled.entry, { status: "paid", paidMinor: 1180_00 });
        assert.strictEqual(yield* refusal(pay("E-1", "P-3", 1)), "invalid_state");
        // Paid in full, it can't be voided until its payments are reversed.
        const voiding = { orgId: ORG, entryId: "E-1", reason: "Raised twice", admitted: OWNERS };
        assert.strictEqual(yield* refusal(ledger.voidEntry(voiding)), "invalid_state");
        yield* openInvoice("E-void");
        const voided = yield* ledger.voidEntry({ ...voiding, entryId: "E-void" });
        assert.include(voided, { status: "void", voidReason: "Raised twice" });
        assert.strictEqual(yield* refusal(pay("E-void", "P-4", 1)), "invalid_state");
      }),
    ),
  );

  it.effect("a reversal reopens the entry once, and then it can be voided", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* openInvoice("E-1");
        yield* pay("E-1", "P-1", 180_00);
        yield* pay("E-1", "P-2", 1000_00);
        const reverse = (paymentId: string, reversalId: string) =>
          ledger.reversePayment({
            orgId: ORG,
            paymentId,
            reversalId,
            reversedDate: "2027-01-25",
            admitted: OWNERS,
          });
        const once = yield* reverse("P-2", "R-2");
        assert.include(once.entry, { status: "partial", paidMinor: 180_00 });
        assert.include(once.reversal, { reversesPaymentId: "P-2", amountMinor: 1000_00 });
        // The same reversal again is what it posted; a second one, or reversing it, is refused.
        assert.deepStrictEqual((yield* reverse("P-2", "R-2")).reversal, once.reversal);
        assert.strictEqual(yield* refusal(reverse("P-2", "R-2b")), "invalid_state");
        assert.strictEqual(yield* refusal(reverse("R-2", "R-R")), "invalid_state");
        assert.include((yield* reverse("P-1", "R-1")).entry, { status: "open", paidMinor: 0 });
        const payments = yield* ledger.listPayments(ORG, "E-1", OWNERS);
        assert.deepStrictEqual(
          payments.map((one) => [one.paymentId, one.reversedByPaymentId, one.reversesPaymentId]),
          [
            ["P-1", "R-1", null],
            ["P-2", "R-2", null],
            ["R-1", null, "P-1"],
            ["R-2", null, "P-2"],
          ],
        );
        yield* ledger.voidEntry({
          orgId: ORG,
          entryId: "E-1",
          reason: "Wrong client",
          admitted: OWNERS,
        });
      }),
    ),
  );

  it.effect("numbers count up per series and never come back, even after a void", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        const numbered = (entryId: string) =>
          ledger
            .createEntry({
              orgId: ORG,
              entryId,
              kind: "invoice",
              title: entryId,
              currency: "INR",
              subtotalMinor: 100,
              number: { prefix: "INV/27/" },
              admitted: OWNERS,
            })
            .pipe(Effect.map((entry) => entry.number));
        assert.strictEqual(yield* numbered("E-1"), "INV/27/001");
        yield* ledger.voidEntry({ orgId: ORG, entryId: "E-1", reason: "Typo", admitted: OWNERS });
        // A number given by hand is stepped over, and a void one is never handed out again.
        yield* ledger.createEntry({
          orgId: ORG,
          entryId: "E-hand",
          kind: "invoice",
          title: "By hand",
          currency: "INR",
          subtotalMinor: 100,
          number: "INV/27/002",
          admitted: OWNERS,
        });
        assert.strictEqual(yield* numbered("E-2"), "INV/27/003");
        assert.strictEqual(
          yield* refusal(
            ledger.createEntry({
              orgId: ORG,
              entryId: "E-dup",
              kind: "invoice",
              title: "Duplicate",
              currency: "INR",
              subtotalMinor: 100,
              number: "INV/27/003",
              admitted: OWNERS,
            }),
          ),
          "conflict",
        );
      }),
    ),
  );

  it.effect("payments racing for the same balance never overpay it", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* openInvoice("E-1");
        const exits = yield* Effect.forEach(
          ["P-a", "P-b", "P-c"],
          (id) => Effect.exit(pay("E-1", id, 600_00)),
          { concurrency: "unbounded" },
        );
        assert.strictEqual(exits.filter((exit) => exit._tag === "Success").length, 1);
        const entry = yield* ledger.getEntry(ORG, "E-1", OWNERS);
        assert.include(entry, { paidMinor: 600_00, status: "partial" });
        assert.lengthOf(yield* ledger.listPayments(ORG, "E-1", OWNERS), 1);
      }),
    ),
  );

  it.effect("an entry outside the admitted scopes reads as missing everywhere", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        const COMPANY = new Set<KinScopeId>([KIN_SCOPE_COMPANY]);
        yield* openInvoice("E-owners");
        yield* openInvoice("E-company", KIN_SCOPE_COMPANY);
        yield* pay("E-owners", "P-1", 100_00);
        assert.deepStrictEqual(
          (yield* ledger.listEntries(ORG, COMPANY)).map((entry) => entry.entryId),
          ["E-company"],
        );
        assert.isUndefined(yield* ledger.getEntry(ORG, "E-owners", COMPANY));
        assert.deepStrictEqual(yield* ledger.listEntries(ORG, new Set()), []);
        assert.strictEqual(
          yield* refusal(ledger.listPayments(ORG, "E-owners", COMPANY)),
          "not_found",
        );
        assert.strictEqual(
          yield* refusal(
            ledger.recordPayment({
              orgId: ORG,
              entryId: "E-owners",
              paymentId: "P-2",
              amountMinor: 1,
              currency: "INR",
              paidDate: "2027-01-20",
              admitted: COMPANY,
            }),
          ),
          "not_found",
        );
        assert.strictEqual(
          yield* refusal(
            ledger.reversePayment({
              orgId: ORG,
              paymentId: "P-1",
              reversalId: "R-1",
              reversedDate: "2027-01-21",
              admitted: COMPANY,
            }),
          ),
          "not_found",
        );
        assert.deepStrictEqual(yield* ledger.summaryByCurrency(ORG, COMPANY), [
          {
            currency: "INR",
            kind: "invoice",
            entries: 1,
            totalMinor: 1180_00,
            paidMinor: 0,
            outstandingMinor: 1180_00,
          },
        ]);
      }),
    ),
  );

  it.effect("backfill copies Money's entries and payments exactly, once", () =>
    withLedger(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* moneyRegisters;
        const tax = JSON.stringify({
          number: "INV/26-27/001",
          tax: { minor: 180_00, currency: "INR" },
        });
        yield* record("INV-1", "invoices", "done", 1180_00, tax, { scope: KIN_SCOPE_COMPANY });
        yield* payment("PAY-1", "INV-1", 1000_00);
        yield* payment("PAY-2", "INV-1", 180_00);
        yield* record("INV-2", "invoices", "waiting", 500_00, "{}");
        yield* payment("PAY-3", "INV-2", 200_00);
        yield* payment("PAY-4", "INV-2", 50_00, 1600);
        yield* record("INV-3", "invoices", "open", 300_00, "{}");
        yield* record("INV-4", "invoices", "dropped", 100_00, "{}");
        yield* record("EXP-1", "expenses", "done", 250_00, "{}");
        yield* record("EXP-2", "expenses", "done", -40_00, "{}");
        yield* record("EXP-3", "expenses", "open", 99_00, "{}");
        yield* record("RCT-1", "receipts", "waiting", 75_00, "{}");
        yield* record("BAD-1", "invoices", "waiting", 10_00, JSON.stringify({ tax: "lots" }));
        yield* record("BAD-2", "expenses", "done", null, "{}");
        yield* record("BAD-3", "invoices", "waiting", 10_00, "{}", { confirmed: 0 });
        yield* record(
          "BAD-4",
          "invoices",
          "waiting",
          10_00,
          JSON.stringify({ tax: { minor: 20_00, currency: "INR" } }),
        );

        const first = yield* backfillMoneyLedger(ORG);
        assert.deepStrictEqual(first, {
          entries: 8,
          // Three payments, one voided with its reversal, and EXP-1, EXP-2 and RCT-1 settling.
          payments: 8,
          already: 0,
          skipped: { malformed: 1, noAmount: 1, suggestion: 1, inconsistent: 1 },
        });
        const second = yield* backfillMoneyLedger(ORG);
        assert.deepStrictEqual(second, {
          entries: 0,
          payments: 0,
          already: 8,
          skipped: first.skipped,
        });

        const entries = yield* ledger.listEntries(ORG, BOTH);
        const byRecord = new Map(entries.map((entry) => [entry.sourceRecordId, entry]));
        const shape = (recordId: string) => {
          const entry = byRecord.get(recordId);
          return (
            entry && [
              entry.kind,
              entry.status,
              entry.totalMinor,
              entry.taxMinor,
              entry.paidMinor,
              entry.currency,
            ]
          );
        };
        assert.deepStrictEqual(shape("INV-1"), [
          "invoice",
          "paid",
          1180_00,
          180_00,
          1180_00,
          "INR",
        ]);
        assert.strictEqual(byRecord.get("INV-1")?.number, "INV/26-27/001");
        assert.strictEqual(byRecord.get("INV-1")?.scopeId, KIN_SCOPE_COMPANY);
        assert.deepStrictEqual(shape("INV-2"), ["invoice", "partial", 500_00, 0, 200_00, "INR"]);
        assert.strictEqual(byRecord.get("INV-2")?.scopeId, KIN_SCOPE_OWNERS);
        assert.deepStrictEqual(shape("INV-3"), ["invoice", "draft", 300_00, 0, 0, "INR"]);
        assert.deepStrictEqual(shape("INV-4"), ["invoice", "void", 100_00, 0, 0, "INR"]);
        assert.deepStrictEqual(shape("EXP-1"), ["expense", "paid", 250_00, 0, 250_00, "INR"]);
        assert.deepStrictEqual(shape("EXP-2"), ["expense", "paid", -40_00, 0, 40_00, "INR"]);
        assert.deepStrictEqual(shape("EXP-3"), ["expense", "open", 99_00, 0, 0, "INR"]);
        assert.deepStrictEqual(shape("RCT-1"), ["receipt", "paid", 75_00, 0, 75_00, "INR"]);
        assert.deepStrictEqual(
          (yield* ledger.listPayments(ORG, "rec:INV-2", BOTH)).map((one) => [
            one.paymentId,
            one.amountMinor,
            one.reversedByPaymentId,
            one.reversesPaymentId,
          ]),
          [
            ["pay:PAY-3", 200_00, null, null],
            ["pay:PAY-4", 50_00, "rev:PAY-4", null],
            ["rev:PAY-4", 50_00, null, "pay:PAY-4"],
          ],
        );
        // Money itself is untouched.
        const [legacy] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_records
          WHERE org_id = ${ORG} AND rev = 1`;
        assert.strictEqual(legacy?.n, 12);
        // A copied entry follows the ledger's rules from here: its payment can be reversed.
        const reversed = yield* ledger.reversePayment({
          orgId: ORG,
          paymentId: "pay:PAY-3",
          reversalId: "R-3",
          reversedDate: "2027-02-01",
          admitted: BOTH,
        });
        assert.include(reversed.entry, { status: "open", paidMinor: 0 });
      }),
    ),
  );

  it.effect("a refund's paid and outstanding carry its sign, so totals reconcile", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* expense("E-cost", 250_00);
        yield* expense("E-refund", -40_00);
        yield* pay("E-cost", "P-cost", 250_00);
        const summary = () =>
          ledger
            .summaryByCurrency(ORG, OWNERS)
            .pipe(
              Effect.map(([row]) => row && [row.totalMinor, row.paidMinor, row.outstandingMinor]),
            );
        // An open refund is still owed back: 250 paid out, 40 to come in.
        assert.deepStrictEqual(yield* summary(), [210_00, 250_00, -40_00]);
        yield* pay("E-refund", "P-refund", 40_00);
        assert.deepStrictEqual(yield* summary(), [210_00, 210_00, 0]);
        yield* ledger.reversePayment({
          orgId: ORG,
          paymentId: "P-cost",
          reversalId: "R-cost",
          reversedDate: "2027-01-25",
          admitted: OWNERS,
        });
        assert.deepStrictEqual(yield* summary(), [210_00, -40_00, 250_00]);
      }),
    ),
  );

  it.effect("a series starts past every number already in it, in one step", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        const entry = (entryId: string, number: string | { prefix: string }) =>
          ledger.createEntry({
            orgId: ORG,
            entryId,
            kind: "invoice",
            title: entryId,
            currency: "INR",
            subtotalMinor: 100,
            number,
            admitted: OWNERS,
          });
        for (let n = 1; n <= 55; n++) yield* entry(`E-${n}`, `INV-${String(n).padStart(3, "0")}`);
        // Suffixes that aren't a whole number, or too long to stay exact, aren't in the series.
        yield* entry("E-draft", "INV-099-draft");
        yield* entry("E-mixed", "INV-123abc");
        yield* entry("E-huge", "INV-99999999999999999999");
        yield* entry("E-other", "BILL-900");
        assert.strictEqual((yield* entry("E-next", { prefix: "INV-" })).number, "INV-056");
        assert.strictEqual((yield* entry("E-after", { prefix: "INV-" })).number, "INV-057");
      }),
    ),
  );

  it.effect("impossible days and a limit that isn't a number are handled", () =>
    withLedger(
      Effect.gen(function* () {
        const ledger = yield* MoneyLedger.MoneyLedger;
        for (const issuedDate of ["2027-02-31", "2027-99-99", "2027-2-3"])
          assert.strictEqual(
            yield* refusal(
              ledger.createEntry({
                orgId: ORG,
                entryId: "E-day",
                kind: "invoice",
                title: "Day",
                currency: "INR",
                subtotalMinor: 100,
                issuedDate,
                admitted: OWNERS,
              }),
            ),
            "invalid_state",
          );
        yield* openInvoice("E-1");
        for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
          assert.lengthOf(yield* ledger.listEntries(ORG, OWNERS, { limit }), 1);
      }),
    ),
  );

  it.effect("a zero entry settled by Money can be voided, and retries must match", () =>
    withLedger(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ledger = yield* MoneyLedger.MoneyLedger;
        yield* sql`INSERT INTO kin_money_entries (org_id, entry_id, kind, scope_id, status,
            title, currency, subtotal_minor, tax_minor, total_minor, paid_minor, created_at,
            updated_at)
          VALUES (${ORG}, 'E-zero', 'invoice', ${KIN_SCOPE_OWNERS}, 'paid', 'Waived', 'INR', 0, 0,
            0, 0, 1, 1)`;
        const voided = yield* ledger.voidEntry({
          orgId: ORG,
          entryId: "E-zero",
          reason: "Never owed",
          admitted: OWNERS,
        });
        assert.include(voided, { status: "void", voidReason: "Never owed" });

        const create = (more: Partial<MoneyLedger.CreateEntryInput>) =>
          ledger.createEntry({
            orgId: ORG,
            entryId: "E-retry",
            kind: "invoice",
            title: "Retainer",
            currency: "INR",
            subtotalMinor: 100,
            counterpartyId: "client-1",
            issuedDate: "2027-01-10",
            dueDate: "2027-02-10",
            number: "INV-7",
            admitted: OWNERS,
            ...more,
          });
        const first = yield* create({});
        assert.deepStrictEqual(yield* create({}), first);
        for (const changed of [
          { counterpartyId: "client-2" },
          { issuedDate: "2027-01-11" },
          { dueDate: null },
          { number: "INV-8" },
        ])
          assert.strictEqual(yield* refusal(create(changed)), "conflict");

        yield* openInvoice("E-1");
        yield* pay("E-1", "P-1", 100_00);
        const reverse = (reversedDate: string) =>
          ledger.reversePayment({
            orgId: ORG,
            paymentId: "P-1",
            reversalId: "R-1",
            reversedDate,
            admitted: OWNERS,
          });
        const once = yield* reverse("2027-01-25");
        assert.deepStrictEqual((yield* reverse("2027-01-25")).reversal, once.reversal);
        assert.strictEqual(yield* refusal(reverse("2027-01-26")), "conflict");
      }),
    ),
  );

  it.effect("backfill skips payments the ledger can't hold, and concurrent runs copy once", () =>
    withLedger(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* moneyRegisters;
        yield* record("INV-frac", "invoices", "waiting", 100_00, "{}");
        yield* payment("PAY-frac", "INV-frac", 12.5);
        yield* record("INV-zero", "invoices", "waiting", 100_00, "{}");
        yield* sql`PRAGMA ignore_check_constraints = ON`;
        yield* payment("PAY-zero", "INV-zero", 0);
        yield* sql`PRAGMA ignore_check_constraints = OFF`;
        // Enough pages that the runs interleave between reading a page and copying it.
        const COPIED = 450;
        for (let n = 1; n <= COPIED; n++)
          yield* record(`INV-ok-${n}`, "invoices", "waiting", 10_00, "{}");

        const runs = yield* Effect.all(
          [backfillMoneyLedger(ORG), backfillMoneyLedger(ORG), backfillMoneyLedger(ORG)],
          { concurrency: "unbounded" },
        );
        for (const run of runs)
          assert.deepStrictEqual(run.skipped, {
            malformed: 0,
            noAmount: 0,
            suggestion: 0,
            inconsistent: 2,
          });
        assert.strictEqual(
          runs.reduce((sum, run) => sum + run.entries, 0),
          COPIED,
        );
        assert.deepStrictEqual(
          runs.map((run) => run.entries + run.already),
          [COPIED, COPIED, COPIED],
        );
      }),
    ),
  );
});
