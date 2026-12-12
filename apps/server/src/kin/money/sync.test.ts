import "../chat/KinChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinOrgId,
  KinPersonId,
  type KinScopeId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import { scopesOver } from "../access/KinScopes.ts";
import { scopesNamed } from "../access/KinScopes.testkit.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as Numbers from "../gendocs/numbering.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinRecords from "../work/KinRecords.ts";
import { moneySummary } from "../work/moneyViews.ts";
import { presetList } from "../work/registers.ts";
import { KIN_OWNER_LEVEL } from "../work/teamView.ts";
import { backfillMoneyLedger } from "./backfill.ts";
import * as MoneyLedger from "./MoneyLedger.ts";
import { syncMoneyRecord } from "./sync.ts";

// Money's writes and the ledger's copy, through Money's own entry points: the same entries,
// payments and totals after every write. Invented company, people and amounts only.
const orgId = KinOrgId.make("fixture");
const ownerId = KinPersonId.make("owner");
const owner = { _tag: "person" as const, personId: ownerId };
const writer: KinRecords.Writer = { actor: owner, via: "owner", askedBy: ownerId };
const NOW = Date.parse("2026-11-12T06:00:00Z");
const layer = Layer.mergeAll(
  KinRecords.layer,
  MoneyLedger.layer,
  Layer.mock(KinIdentity)({
    owner: { ...owner, orgId },
    isAgentThread: () => true,
    isLeadThread: () => true,
  }),
).pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-money-sync-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented', '2026-11-01T00:00:00Z')`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at,
      sees_money, access)
    VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', '', 1, 'owner')`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
    '02:00', 0, 1, '09:00', '{}')`;
  for (const list of ["invoices", "expenses", "receipts"] as const)
    yield* presetList(orgId, list, NOW);
});

/** Every scope the ledger's entries sit in: the owner's view. */
const everyScope = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: KinScopeId;
  }>`SELECT DISTINCT scope_id AS id FROM kin_money_entries`;
  return new Set(rows.map((row) => row.id));
});

/**
 * Money's records and the ledger agree: one entry per counted record, its paid what Money's
 * standing payments come to, each Money payment copied once and reversed once Money voids it.
 */
const inStep = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const legacy = yield* sql<{
    recordId: string;
    registerId: string;
    amount: number;
    state: string;
    paid: number;
  }>`SELECT r.record_id AS "recordId", r.register_id AS "registerId", r.amount_minor AS amount, r.state,
      COALESCE((SELECT SUM(p.amount_minor) FROM kin_record_payments p WHERE p.org_id = r.org_id
        AND p.record_id = r.record_id AND p.voided_at IS NULL), 0) AS paid
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.confirmed = 1
      AND r.register_id IN ('invoices', 'expenses', 'receipts') AND r.amount_minor IS NOT NULL`;
  const entries = yield* sql<{
    source: string;
    total: number;
    paid: number;
    status: string;
    standing: number;
  }>`SELECT e.source_record_id AS source, e.total_minor AS total, e.paid_minor AS paid, e.status,
      COALESCE((SELECT SUM(p.amount_minor) FROM kin_money_payments p WHERE p.org_id = e.org_id
        AND p.entry_id = e.entry_id AND p.reverses_payment_id IS NULL
        AND p.reversed_by_payment_id IS NULL), 0) AS standing
    FROM kin_money_entries e WHERE e.org_id = ${orgId}`;
  const bySource = new Map(entries.map((entry) => [entry.source, entry]));
  assert.strictEqual(entries.length, new Set(entries.map((entry) => entry.source)).size);
  for (const record of legacy) {
    const entry = bySource.get(record.recordId);
    assert.isDefined(entry, record.recordId);
    assert.strictEqual(entry!.total, record.amount, record.recordId);
    // Paid in the ledger is what its standing payments come to, always.
    assert.strictEqual(entry!.paid, entry!.standing, record.recordId);
    // Money settles a paid entry, or a receipt issued for money received, by its state alone.
    const settled =
      record.state === "done" || (record.registerId === "receipts" && record.state === "waiting");
    if (record.state === "dropped") assert.strictEqual(entry!.status, "void");
    else
      assert.strictEqual(
        entry!.paid,
        settled ? Math.abs(record.amount) : record.paid,
        record.recordId,
      );
  }
  // Every Money payment of a counted entry is in the ledger, standing once exactly when Money's
  // stands; a copy posted again after a reversal carries a `:n` suffix.
  const copied = yield* sql<{ paymentId: string; live: number; copies: number; standing: number }>`
    SELECT p.payment_id AS "paymentId", p.voided_at IS NULL AS live,
      COUNT(m.payment_id) AS copies,
      COALESCE(SUM(m.reversed_by_payment_id IS NULL), 0) AS standing
    FROM kin_record_payments p
    JOIN kin_money_entries e ON e.org_id = p.org_id AND e.source_record_id = p.record_id
    LEFT JOIN kin_money_payments m ON m.org_id = p.org_id AND (m.source_payment_id = p.payment_id
      OR substr(m.source_payment_id, 1, length(p.payment_id) + 1) = p.payment_id || ':')
    WHERE p.org_id = ${orgId} AND e.void_reason IS NOT 'No longer counted in Money'
    GROUP BY p.payment_id`;
  for (const one of copied) {
    assert.isAbove(one.copies, 0, one.paymentId);
    assert.strictEqual(one.standing, one.live, one.paymentId);
  }
});

const paymentsOf = (recordId: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      paymentId: string;
      amountMinor: number;
      currency: string;
      reversesPaymentId: string | null;
      reversedByPaymentId: string | null;
    }>`SELECT payment_id AS "paymentId", amount_minor AS "amountMinor", currency,
        reverses_payment_id AS "reversesPaymentId", reversed_by_payment_id AS "reversedByPaymentId"
      FROM kin_money_payments WHERE org_id = ${orgId} AND entry_id = ${`rec:${recordId}`}
      ORDER BY payment_id`,
  );

/** A write to Money's record that bypasses Money's entry points, then the ledger's sync. */
const rewrite = (recordId: string, fieldsJson: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`UPDATE kin_records SET fields_json = ${fieldsJson}
          WHERE org_id = ${orgId} AND record_id = ${recordId}`;
        yield* syncMoneyRecord(orgId, recordId);
      }),
    );
  });

const ledgerOf = (recordId: string) =>
  Effect.gen(function* () {
    const ledger = yield* MoneyLedger.MoneyLedger;
    const admitted = yield* everyScope;
    const entry = (yield* ledger.listEntries(orgId, admitted)).find(
      (one) => one.sourceRecordId === recordId,
    );
    if (entry === undefined) return undefined;
    const payments = yield* ledger.listPayments(orgId, entry.entryId, admitted);
    return { entry, payments };
  });

const invoice = (originKey: string, minor: number, more: Partial<KinRecords.CreateInput> = {}) =>
  Effect.flatMap(KinRecords.KinRecords, (records) =>
    records.create(orgId, writer, {
      list: "invoices",
      originKey,
      title: `Invented ${originKey}`,
      owner,
      amount: { minor, currency: "INR" },
      dateAt: Date.parse("2026-11-01T06:00:00Z"),
      dueAt: Date.parse("2026-11-30T06:00:00Z"),
      ...more,
    }),
  ).pipe(Effect.map(({ row }) => row));

const pay = (key: string, minor: number, originKey: string) =>
  Effect.flatMap(KinRecords.KinRecords, (records) =>
    records.pay(orgId, writer, key, {
      amount: { minor, currency: "INR" },
      paidOn: "2026-11-10",
      originKey,
    }),
  );

describe("Money's ledger in step with Money", () => {
  it.effect("an invoice's issue, payments, reversal, void and undo all land in the ledger", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* KinRecords.KinRecords;
      const made = yield* invoice("retainer", 1180_00, {
        state: "open",
        fields: { tax: { minor: 180_00, currency: "INR" } },
      });
      const drafted = yield* ledgerOf(made.recordId);
      assert.include(drafted?.entry, {
        kind: "invoice",
        status: "draft",
        subtotalMinor: 1000_00,
        taxMinor: 180_00,
        totalMinor: 1180_00,
        paidMinor: 0,
        issuedDate: "2026-11-01",
        dueDate: "2026-11-30",
      });
      const issued = yield* Numbers.issue(orgId, writer, made.key);
      const open = yield* ledgerOf(made.recordId);
      assert.include(open?.entry, { status: "open", number: issued.number });

      const first = yield* pay(made.key, 400_00, "pay-1");
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        status: "partial",
        paidMinor: 400_00,
      });
      // A retry records nothing more, in Money or the ledger.
      yield* pay(made.key, 400_00, "pay-1");
      const { paymentId: second } = yield* pay(made.key, 780_00, "pay-2");
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        status: "paid",
        paidMinor: 1180_00,
      });
      yield* inStep;

      // Taking a payment back reverses it with a row of its own; the posted one only gains the link.
      yield* records.voidPayment(orgId, writer, made.key, first.paymentId);
      const reversed = yield* ledgerOf(made.recordId);
      assert.include(reversed?.entry, { status: "partial", paidMinor: 780_00 });
      assert.deepStrictEqual(
        reversed?.payments
          .map((one) => [
            one.paymentId,
            one.amountMinor,
            one.reversesPaymentId,
            one.reversedByPaymentId,
          ])
          .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
        [
          [`pay:${first.paymentId}`, 400_00, null, `rev:${first.paymentId}`],
          [`pay:${second}`, 780_00, null, null],
          [`rev:${first.paymentId}`, 400_00, `pay:${first.paymentId}`, null],
        ].toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      );
      yield* inStep;

      // Voided once nothing stands on it, and back again with its number.
      yield* records.voidPayment(orgId, writer, made.key, second);
      yield* Numbers.voidEntry(orgId, writer, made.key);
      assert.include((yield* ledgerOf(made.recordId))?.entry, { status: "void", paidMinor: 0 });
      yield* inStep;
      yield* Numbers.unvoidEntry(orgId, writer, made.key);
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        status: "open",
        number: issued.number,
        voidedAt: null,
      });
      yield* inStep;

      // The ledger's own figures are Money's: what is owed, per currency.
      const ledger = yield* MoneyLedger.MoneyLedger;
      const [owedRow] = yield* ledger.summaryByCurrency(orgId, yield* everyScope, {
        kind: "invoice",
      });
      const summary = yield* moneySummary(orgId, NOW, KIN_OWNER_LEVEL);
      assert.deepStrictEqual(summary.owed.total, [
        { minor: owedRow!.outstandingMinor, currency: owedRow!.currency },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("expenses and receipts settle by their state, and a suggestion waits until kept", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* KinRecords.KinRecords;
      const { row: spent } = yield* records.create(orgId, writer, {
        list: "expenses",
        originKey: "power",
        title: "Invented power bill",
        owner,
        amount: { minor: 450_00, currency: "INR" },
        dateAt: Date.parse("2026-11-07T06:00:00Z"),
        state: "done",
      });
      assert.include((yield* ledgerOf(spent.recordId))?.entry, {
        kind: "expense",
        status: "paid",
        paidMinor: 450_00,
      });
      // Reopened, the settlement is reversed; closed again, posted again under a new id.
      yield* records.update(orgId, writer, spent.key, { state: "open" });
      assert.include((yield* ledgerOf(spent.recordId))?.entry, { status: "open", paidMinor: 0 });
      yield* records.update(orgId, writer, spent.key, { state: "done" });
      const settled = yield* ledgerOf(spent.recordId);
      assert.include(settled?.entry, { status: "paid", paidMinor: 450_00 });
      assert.deepStrictEqual(
        settled?.payments
          .map((one) => [one.paymentId, one.reversedByPaymentId])
          .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
        [
          [`rev:settle:${spent.recordId}`, null],
          [`settle:${spent.recordId}`, `rev:settle:${spent.recordId}`],
          [`settle:${spent.recordId}:1`, null],
        ],
      );

      // A suggestion has no amount to count yet: Money's write succeeds and the ledger waits.
      const { row: suggested } = yield* records.create(orgId, writer, {
        list: "expenses",
        originKey: "taxi",
        title: "Invented taxi",
        owner,
        amount: { minor: 12_00, currency: "INR" },
        state: "open",
        confirmed: false,
      });
      assert.isUndefined(yield* ledgerOf(suggested.recordId));
      yield* records.update(orgId, writer, suggested.key, { confirmed: true });
      assert.include((yield* ledgerOf(suggested.recordId))?.entry, {
        status: "open",
        totalMinor: 12_00,
      });
      // An amount cleared takes it out of every total, and its number with it.
      yield* records.update(orgId, writer, suggested.key, { amount: null });
      assert.include((yield* ledgerOf(suggested.recordId))?.entry, { status: "void" });

      const { row: received } = yield* records.create(orgId, writer, {
        list: "receipts",
        originKey: "advance",
        title: "Invented advance",
        owner,
        amount: { minor: 75_00, currency: "INR" },
        dateAt: Date.parse("2026-11-08T06:00:00Z"),
        state: "waiting",
      });
      assert.include((yield* ledgerOf(received.recordId))?.entry, {
        kind: "receipt",
        status: "paid",
        paidMinor: 75_00,
      });
      yield* inStep;

      const ledger = yield* MoneyLedger.MoneyLedger;
      const spentRows = yield* ledger.summaryByCurrency(orgId, yield* everyScope, {
        kind: "expense",
      });
      assert.deepStrictEqual(
        spentRows.map((one) => [one.entries, one.totalMinor, one.paidMinor]),
        [[1, 450_00, 450_00]],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a write that rolls back leaves nothing in the ledger", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const failed = yield* Effect.flip(
        sql.withTransaction(
          Effect.gen(function* () {
            const made = yield* invoice("rolled-back", 500_00);
            yield* Numbers.issue(orgId, writer, made.key);
            yield* pay(made.key, 100_00, "rolled-back-pay");
            return yield* Effect.fail("cancelled" as const);
          }),
        ),
      );
      assert.strictEqual(failed, "cancelled");
      assert.deepStrictEqual(
        yield* sql`SELECT (SELECT COUNT(*) FROM kin_money_entries) AS entries,
          (SELECT COUNT(*) FROM kin_money_payments) AS payments,
          (SELECT COUNT(*) FROM kin_records WHERE register_id = 'invoices') AS records`,
        [{ entries: 0, payments: 0, records: 0 }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a backfill and the live writes after it count each entry and payment once", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const made = yield* invoice("before-ledger", 300_00);
      yield* Numbers.issue(orgId, writer, made.key);
      yield* pay(made.key, 100_00, "before-1");
      // As a company that wrote Money before the ledger kept up: nothing copied yet.
      yield* sql`DELETE FROM kin_money_payments`;
      yield* sql`DELETE FROM kin_money_entries`;
      const first = yield* backfillMoneyLedger(orgId);
      assert.include(first, { entries: 1, payments: 1, already: 0 });
      yield* pay(made.key, 200_00, "after-1");
      const again = yield* backfillMoneyLedger(orgId);
      assert.include(again, { entries: 0, payments: 0, already: 1 });
      const after = yield* ledgerOf(made.recordId);
      assert.include(after?.entry, { status: "paid", paidMinor: 300_00 });
      assert.lengthOf(after!.payments, 2);
      yield* inStep;
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a paid invoice out of the ledger and back again posts its payments again", () =>
    Effect.gen(function* () {
      yield* seed;
      const tax = JSON.stringify({ tax: { minor: 180_00, currency: "INR" } });
      const made = yield* invoice("round-trip", 1180_00, { fields: JSON.parse(tax) });
      yield* Numbers.issue(orgId, writer, made.key);
      const { paymentId } = yield* pay(made.key, 400_00, "round-trip-pay");
      const fields = (yield* ledgerOf(made.recordId))!.entry;
      assert.include(fields, { status: "partial", paidMinor: 400_00 });

      yield* rewrite(made.recordId, JSON.stringify({ tax: { minor: 180_00, currency: "USD" } }));
      assert.include((yield* ledgerOf(made.recordId))?.entry, { status: "void", paidMinor: 0 });

      yield* rewrite(made.recordId, tax);
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        status: "partial",
        paidMinor: 400_00,
      });
      assert.deepStrictEqual(
        (yield* paymentsOf(made.recordId)).map((one) => [one.paymentId, one.reversedByPaymentId]),
        [
          [`pay:${paymentId}`, `rev:pay:${paymentId}`],
          [`pay:${paymentId}:1`, null],
          [`rev:pay:${paymentId}`, null],
        ],
      );
      // Synced again, nothing changes.
      yield* rewrite(made.recordId, tax);
      assert.lengthOf(yield* paymentsOf(made.recordId), 3);
      yield* inStep;
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a settled expense's new currency reverses in the old one and settles in the new", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* KinRecords.KinRecords;
      for (const [originKey, minor] of [
        ["same-amount", 1000],
        ["new-amount", 12],
      ] as const) {
        const { row } = yield* records.create(orgId, writer, {
          list: "expenses",
          originKey,
          title: `Invented ${originKey}`,
          owner,
          amount: { minor: 1000, currency: "INR" },
          dateAt: Date.parse("2026-11-07T06:00:00Z"),
          state: "done",
        });
        yield* records.update(orgId, writer, row.key, { amount: { minor, currency: "USD" } });
        assert.include((yield* ledgerOf(row.recordId))?.entry, {
          status: "paid",
          currency: "USD",
          paidMinor: minor,
        });
        assert.deepStrictEqual(
          (yield* paymentsOf(row.recordId)).map((one) => [
            one.paymentId,
            one.amountMinor,
            one.currency,
            one.reversedByPaymentId,
          ]),
          [
            [`rev:settle:${row.recordId}`, 1000, "INR", null],
            [`settle:${row.recordId}`, 1000, "INR", `rev:settle:${row.recordId}`],
            [`settle:${row.recordId}:1`, minor, "USD", null],
          ],
        );
      }
      yield* inStep;
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a voided invoice with a payment, once uncountable, keeps nothing paid", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const made = yield* invoice("voided-paid", 500_00);
      yield* Numbers.issue(orgId, writer, made.key);
      yield* pay(made.key, 100_00, "voided-paid-pay");
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE kin_records SET state = 'dropped'
            WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
          yield* syncMoneyRecord(orgId, made.recordId);
        }),
      );
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        status: "void",
        paidMinor: 100_00,
      });

      yield* rewrite(made.recordId, JSON.stringify({ tax: { minor: 1, currency: "USD" } }));
      assert.include((yield* ledgerOf(made.recordId))?.entry, { status: "void", paidMinor: 0 });
      assert.isTrue(
        (yield* paymentsOf(made.recordId)).every((one) =>
          one.reversesPaymentId === null ? one.reversedByPaymentId !== null : true,
        ),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("moving a money entry to another scope moves its ledger copy with it", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const made = yield* invoice("moved", 500_00);
      const before = (yield* ledgerOf(made.recordId))!.entry.scopeId;
      const nextScopeId = before === KIN_SCOPE_COMPANY ? KIN_SCOPE_OWNERS : KIN_SCOPE_COMPANY;
      yield* scopesOver(sql).transferScope(
        orgId,
        { ...owner, ownTap: true },
        { table: "kin_records", entityId: made.recordId, nextScopeId },
      );
      assert.deepStrictEqual(
        yield* sql`SELECT scope_id AS "scopeId" FROM kin_money_entries
          WHERE source_record_id = ${made.recordId}`,
        [{ scopeId: nextScopeId }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "restart reverses a removed import once, while copy-only backfill leaves it alone",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const made = yield* invoice("gone-before-sync", 300_00);
        yield* Numbers.issue(orgId, writer, made.key);
        yield* pay(made.key, 100_00, "gone-pay");
        yield* sql`DELETE FROM kin_record_payments WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
        yield* sql`DELETE FROM kin_issued_numbers WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
        yield* sql`DELETE FROM kin_record_changes WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
        yield* sql`DELETE FROM kin_records WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
        yield* backfillMoneyLedger(orgId);
        assert.include((yield* ledgerOf(made.recordId))?.entry, {
          status: "partial",
          paidMinor: 100_00,
        });
        yield* backfillMoneyLedger(orgId, { reconcile: true });
        const repaired = yield* ledgerOf(made.recordId);
        assert.include(repaired?.entry, { status: "void", paidMinor: 0 });
        assert.lengthOf(repaired!.payments, 2);
        yield* backfillMoneyLedger(orgId, { reconcile: true });
        assert.deepStrictEqual(yield* ledgerOf(made.recordId), repaired);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("the host's start brings an entry copied before live writes back in step", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const made = yield* invoice("drifted", 300_00);
      yield* Numbers.issue(orgId, writer, made.key);
      // Money changed it while nothing kept the ledger's copy in step.
      yield* sql`UPDATE kin_records SET title = 'Invented renamed', amount_minor = 350_00
        WHERE org_id = ${orgId} AND record_id = ${made.recordId}`;
      assert.include(yield* backfillMoneyLedger(orgId), { already: 1 });
      assert.include((yield* ledgerOf(made.recordId))?.entry, { totalMinor: 300_00 });

      assert.include(yield* backfillMoneyLedger(orgId, { reconcile: true }), { already: 1 });
      assert.include((yield* ledgerOf(made.recordId))?.entry, {
        title: "Invented renamed",
        totalMinor: 350_00,
      });
      yield* inStep;
    }).pipe(Effect.provide(layer)),
  );
});
