import { assert, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { rowsFor } from "./ArrivalStore.ts";

const orgId = AvalonOrgId.make("org");

const contact = (
  id: string,
  fields: object,
  more: { readonly state?: string; readonly party?: string } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
        owner_id, party_id, fields_json, created_at, updated_at, created_by_kind, created_by_id,
        origin_key)
      VALUES (${orgId}, ${id}, 'contacts', ${id.toUpperCase()}, ${`Contact ${id}`},
        ${more.state ?? "open"}, 'person', 'owner', ${more.party ?? null}, ${JSON.stringify(fields)},
        0, 0, 'person', 'owner', ${id})`;
  });

/** What a pass reads for these senders among `filler` other contacts, and the plan it ran. */
const passWith = (filler: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '2026-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
      VALUES (${orgId}, 'clients', 'Clients', 'CL', 1, 0), (${orgId}, 'contacts', 'Contacts', 'CT', 1, 0)`;
    yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
        owner_id, created_at, updated_at, created_by_kind, created_by_id, origin_key)
      VALUES (${orgId}, 'client-1', 'clients', 'CL-1', 'Brightwell', 'person', 'owner', 0, 0,
        'person', 'owner', 'client-1')`;
    yield* contact("alpha", { email: "Alpha@Example.com" }, { party: "client-1" });
    yield* contact("beta", {
      email: "beta@example.com",
      emails: ["beta@example.com", "b2@example.com"],
    });
    yield* contact("gamma", { email: "gamma@example.com" }, { state: "done" });
    // Alpha's address kept as another contact's second one: the main address wins.
    yield* contact("delta", {
      email: "other@example.com",
      emails: ["other@example.com", "alpha@example.com"],
    });
    for (let i = 0; i < filler; i++)
      yield* contact(
        `filler-${i}`,
        i % 3 === 0
          ? {
              email: `filler-${i}@example.com`,
              emails: [`filler-${i}@example.com`, `f${i}@x.test`],
            }
          : { email: `filler-${i}@example.com` },
      );
    const ran: Array<readonly [string, ReadonlyArray<unknown>]> = [];
    const rows = yield* rowsFor(
      orgId,
      "mailbox",
      [],
      ["alpha@example.com", "b2@example.com", "gamma@example.com", "nobody@example.com"],
    ).pipe(
      Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Effect.sync(() => {
          const [text, params] = statement.compile();
          if (/AS email/.test(text)) ran.push([text, params]);
          return statement;
        }),
      ),
    );
    assert.lengthOf(ran, 1);
    const [text, params] = ran[0]!;
    const plan = (yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, params)).map(
      (row) => row.detail,
    );
    return { contacts: [...rows.contacts.entries()], plan };
  }).pipe(Effect.provide(makeMigratedSqliteLayer()));

it.effect("a mail-feed pass reads its senders' contacts, never every contact", () =>
  Effect.gen(function* () {
    const few = yield* passWith(3);
    const many = yield* passWith(300);
    assert.deepStrictEqual(many.contacts, few.contacts);
    assert.deepStrictEqual(
      few.contacts.map(([email, row]) => [email, row.key, row.clientKey]),
      [
        ["b2@example.com", "BETA", null],
        ["alpha@example.com", "ALPHA", "CL-1"],
      ],
    );
    for (const { plan } of [few, many]) {
      // The main address by its index; other addresses only among contacts keeping several.
      assert.include(
        plan,
        "SEARCH r2 USING INDEX idx_avalon_records_contact_email (org_id=? AND <expr>=?)",
      );
      assert.include(plan, "SEARCH r2 USING INDEX idx_avalon_records_contact_emails (org_id=?)");
      assert.isFalse(
        plan.some((step) =>
          /\b(SCAN|SEARCH) r\b(?! USING INDEX sqlite_autoindex_avalon_records_1 \(org_id=\? AND record_id=\?\))/.test(
            step,
          ),
        ),
        plan.join(" | "),
      );
    }
  }),
);
