import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { inStudio, openStudio } from "../connections/studio.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { registerRecordKey } from "../spaceEngine/search/keys.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { Raw } from "../spaceEngine/types.ts";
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

it.effect("mail belongs to the records whose Space takes it, and to no others", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '2026-01-01T00:00:00.000Z')`;
    const store = yield* spaceStore();
    const published = yield* store.publish(orgId, {
      sources: [
        {
          space: "crew",
          version: 1,
          body: `
space: crew
name: Crew
kinds:
  sites:
    title: name
    words: {one: Site, many: Sites}
    fields: {name: {type: text, need: true}}
  riggers:
    title: name
    words: {one: Rigger, many: Riggers}
    fields:
      name: {type: text, need: true}
      referred_to: {type: link, to: sites}
      site: {type: link, to: sites}
      mail: {type: text, as: email}
      day_rate: {type: money}
    takes: {received_mail: {from: mail, about: site}}
  leads:
    title: name
    words: {one: Lead, many: Leads}
    fields:
      name: {type: text, need: true}
      mail: {type: text, as: email}
      note: {type: text}
`,
        },
      ],
      over: 0,
      checkId: "crew",
      by: owner,
    });
    assert.isTrue(published.ok);
    const add = (kind: string, given: Readonly<Record<string, Raw>>) => ({
      do: "add" as const,
      kind,
      with: given,
    });
    yield* inStudio(
      orgId,
      owner,
      add("sites", { name: "North dock" }),
      add("sites", { name: "South dock" }),
    );
    yield* inStudio(
      orgId,
      owner,
      // Has an amount, and links to two sites: only what the Space says decides.
      add("riggers", {
        name: "Ivo",
        mail: "Ivo.K@Crew.example",
        day_rate: 90000,
        referred_to: "sites:1",
        site: "sites:2",
      }),
      add("riggers", { name: "Ivo at home", mail: "ivo.k@crew.example.net" }),
      add("leads", { name: "Maybe", mail: "maybe@far.example", note: "ivo.k@crew.example" }),
    );
    const senders = ["ivo.k@crew.example", "maybe@far.example", 'odd"@"far.example', "@", ""];
    const { contacts } = yield* rowsFor(orgId, "mailbox", [], senders, []);
    assert.deepStrictEqual(Object.fromEntries(contacts), {
      "ivo.k@crew.example": { said: "rigger riggers:1 Ivo", of: "site sites:2 South dock" },
    });
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);
