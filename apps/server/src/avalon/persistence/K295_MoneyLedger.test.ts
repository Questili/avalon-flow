import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { makeMigratedSqliteLayer } from "./migratedSqlite.testkit.ts";
import MoneyLedger from "./migrations/K295_MoneyLedger.ts";

const TABLES = ["avalon_money_entries", "avalon_money_payments", "avalon_money_sequences"];

it.effect("K295 makes the ledger tables, and running it again keeps what they hold", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = sql<{ name: string }>`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN ${sql.in(TABLES)} ORDER BY name`;
    assert.deepStrictEqual(
      (yield* tables).map((row) => row.name),
      TABLES,
    );

    yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
      VALUES ('org-k295', 'Larkspur Studio', '2027-01-15T00:00:00.000Z')`;
    const entry = (
      id: string,
      more: { total?: number; subtotal?: number; currency?: string } = {},
    ) =>
      sql`INSERT INTO avalon_money_entries (org_id, entry_id, kind, status, title, currency,
          subtotal_minor, tax_minor, total_minor, created_at, updated_at)
        VALUES ('org-k295', ${id}, 'invoice', 'open', 'Studio retainer', ${more.currency ?? "INR"},
          ${more.subtotal ?? 1000}, 180, ${more.total ?? 1180}, 1, 1)`;
    yield* entry("E-1");
    yield* sql`INSERT INTO avalon_money_payments (org_id, payment_id, entry_id, amount_minor,
        currency, paid_date, created_at)
      VALUES ('org-k295', 'P-1', 'E-1', 500, 'INR', '2027-01-15', 1)`;
    yield* sql`INSERT INTO avalon_money_sequences (org_id, kind, prefix, next_value)
      VALUES ('org-k295', 'invoice', 'INV-', 4)`;

    yield* MoneyLedger;
    yield* MoneyLedger;

    for (const table of TABLES)
      assert.lengthOf(
        yield* sql`SELECT 1 FROM ${sql.literal(table)} WHERE org_id = 'org-k295'`,
        1,
        table,
      );
    const [scope] = yield* sql<{
      scope: string;
    }>`SELECT scope_id AS scope FROM avalon_money_entries`;
    assert.strictEqual(scope?.scope, "owners");

    const refused = (statement: Effect.Effect<unknown, SqlError.SqlError>) =>
      Effect.exit(statement).pipe(Effect.map((exit) => exit._tag === "Failure"));
    // A total that isn't subtotal plus tax, and a currency that isn't a code, are refused.
    assert.isTrue(yield* refused(entry("E-2", { total: 1000 })));
    assert.isTrue(yield* refused(entry("E-3", { currency: "RUPEE" })));
    assert.isTrue(yield* refused(entry("E-4", { subtotal: 10.5, total: 190.5 })));
    // A posted payment is reversed, never changed.
    assert.isTrue(
      yield* refused(
        sql`UPDATE avalon_money_payments SET amount_minor = 400 WHERE payment_id = 'P-1'`,
      ),
    );
    yield* sql`UPDATE avalon_money_payments SET reversed_by_payment_id = 'P-2'
      WHERE payment_id = 'P-1'`;
    assert.isTrue(
      yield* refused(
        sql`UPDATE avalon_money_payments SET reversed_by_payment_id = 'P-3' WHERE payment_id = 'P-1'`,
      ),
    );
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);
