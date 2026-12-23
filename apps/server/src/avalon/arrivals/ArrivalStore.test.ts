import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { inStudio, openStudio } from "../connections/studio.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { registerRecordKey } from "../spaceEngine/search/keys.ts";
import { rowsFor } from "./ArrivalStore.ts";
import { classify } from "./classify.ts";

const orgId = AvalonOrgId.make("org");
const owner = AvalonPersonId.make("owner");

it.effect("a mail-feed pass finds its senders and the papers it names in any Space", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '2026-01-01T00:00:00.000Z')`;
    yield* openStudio(orgId, owner);
    const person = (name: string, emails: ReadonlyArray<string>, client?: string) => ({
      do: "add" as const,
      kind: "contacts",
      with: { name, emails, ...(client === undefined ? {} : { client }) },
    });
    const paper = (what: string) => ({
      do: "add" as const,
      kind: "invoices",
      with: { what, total: { minor: 5900000, currency: "INR" } },
    });
    yield* inStudio(
      orgId,
      owner,
      { do: "add", kind: "clients", with: { name: "Brightwell" } },
      // Alpha's address kept as another contact's second one: the first address wins.
      person("Delta", ["other@example.com", "alpha@example.com"]),
    );
    yield* inStudio(
      orgId,
      owner,
      person("Alpha", ["Alpha@Example.com"], "clients:1"),
      person("Beta", ["beta@example.com", "b2@example.com"]),
      person("Gamma", ["gamma@example.com"]),
      paper("November"),
      paper("December"),
    );
    yield* inStudio(orgId, owner, { do: "move", id: "contacts:4", by: "leave" });
    yield* inStudio(orgId, owner, { do: "move", id: "invoices:1", by: "issue" });
    yield* registerRecordKey(orgId, "invoices:2", "INV-7");
    const subjects = ["Paid INV/26-27/001", "Re: INV-7", "About invoices:2", "INV/26-27/0011"];
    const rows = yield* rowsFor(
      orgId,
      "mailbox",
      [],
      ["alpha@example.com", "b2@example.com", "gamma@example.com", "nobody@example.com"],
      subjects,
    );
    assert.deepStrictEqual(Object.fromEntries(rows.contacts), {
      "alpha@example.com": {
        said: "contact contacts:2 Alpha",
        of: "client clients:1 Brightwell",
      },
      "b2@example.com": { said: "contact contacts:3 Beta", of: null },
    });
    const reasons = subjects.map(
      (subject) =>
        classify(
          {
            threadId: "t",
            from: "x@far.example",
            fromAddress: "x@far.example",
            to: [],
            cc: [],
            subject,
            authResults: [],
            listUnsubscribe: false,
            precedence: null,
            autoSubmitted: null,
            bulk: false,
            hasFile: false,
          },
          rows,
        ).reason,
    );
    assert.deepStrictEqual(reasons, [
      "names invoice INV/26-27/001 (invoices:1)",
      "names invoice invoices:2",
      "names invoice invoices:2",
      "no rule matched",
    ]);
    // A void one is closed, and a mail about it wakes nobody.
    yield* inStudio(orgId, owner, { do: "move", id: "invoices:1", by: "void" });
    assert.deepStrictEqual((yield* rowsFor(orgId, "mailbox", [], [], [subjects[0]!])).money, []);
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);
