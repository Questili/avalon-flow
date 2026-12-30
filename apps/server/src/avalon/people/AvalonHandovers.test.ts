import { assert, it } from "@effect/vitest";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { scopesLayer, seedCompany } from "../access/AvalonScopes.testkit.ts";
import * as Operations from "../operations/Operations.ts";
import * as Handovers from "./AvalonHandovers.ts";

const layer = Layer.effect(Handovers.AvalonHandovers, Handovers.make).pipe(
  Layer.provideMerge(Operations.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(scopesLayer),
);

const outcome = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.match({ onFailure: (error) => error.message, onSuccess: () => "done" }));

it.effect("only an owner gives and takes back, and the one store answers who holds it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { orgId, person } = yield* seedCompany("hand", [
      { id: "owner", access: "owner" },
      { id: "co", access: "co_owner" },
      { id: "zoya", access: "member" },
      { id: "ravi", access: "member" },
    ]);
    yield* sql`INSERT INTO avalon_connections (org_id, connection_id, label, kind, url_host, auth,
        reach, state, created_at, updated_at)
      VALUES (${orgId}, 'sales-box', 'Sales', 'builtin', 'mail', 'oauth', 'closed', 'active', 1, 1)`;
    const service = yield* Handovers.AvalonHandovers;
    const as = (id: string) => ({ orgId, personId: person(id), via: "rpc" as const });
    const to = (id: string, thing: "books" | "money" | "mailbox", scope?: string) => ({
      orgId,
      personId: person(id),
      thing,
      ...(scope === undefined ? {} : { scope }),
    });

    assert.strictEqual(
      yield* outcome(service.give(as("ravi"), to("zoya", "books"))),
      "Only an owner can do that.",
    );
    assert.strictEqual(yield* outcome(service.give(as("co"), to("zoya", "books"))), "done");
    assert.isTrue(yield* Handovers.holds(orgId, person("zoya"), "books"));
    // The SQL form other checks embed answers the same.
    const sqlHolders = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
      FROM avalon_people p WHERE p.org_id = ${orgId}
        AND ${sql.literal(Handovers.holdsSql("p.org_id", "p.person_id", "books"))}
      ORDER BY p.person_id`;
    assert.deepStrictEqual(
      sqlHolders.map(({ personId }) => personId),
      [person("co"), person("owner"), person("zoya")],
    );
    assert.isFalse(yield* Handovers.holds(orgId, person("ravi"), "books"));
    assert.isTrue(yield* Handovers.holds(orgId, person("owner"), "books"));
    assert.deepStrictEqual(
      [...(yield* Handovers.holders(orgId, "books"))],
      [person("co"), person("owner"), person("zoya")],
    );
    // A holder can't pass it on.
    assert.strictEqual(
      yield* outcome(service.give(as("zoya"), to("ravi", "books"))),
      "Only an owner can do that.",
    );

    // Money is the Team page's switch: written to its column, and its scope follows.
    yield* service.give(as("owner"), to("zoya", "money"));
    const [money] = yield* sql<{ sees: number; finance: number }>`SELECT p.sees_money AS sees,
        EXISTS (SELECT 1 FROM avalon_scope_members m WHERE m.org_id = p.org_id
          AND m.person_id = p.person_id AND m.scope_id = 'dept:finance') AS finance
      FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${person("zoya")}`;
    assert.deepStrictEqual(money, { sees: 1, finance: 1 });

    // A shared mailbox is handed over one at a time.
    assert.strictEqual(
      yield* outcome(service.give(as("owner"), to("zoya", "mailbox"))),
      "Say which shared mailbox.",
    );
    yield* service.give(as("owner"), to("zoya", "mailbox", "sales-box"));
    assert.isTrue(yield* Handovers.holds(orgId, person("zoya"), "mailbox", "sales-box"));
    assert.isFalse(yield* Handovers.holds(orgId, person("zoya"), "mailbox", "other-box"));
    const held = yield* Handovers.heldBy(orgId, person("zoya"));
    assert.deepStrictEqual(held, [
      { thing: "money" },
      { thing: "books" },
      { thing: "mailbox", scope: "sales-box" },
    ]);

    const result = yield* service.takeBack(as("owner"), to("zoya", "books"));
    assert.deepStrictEqual(
      result.handovers.map(({ thing }) => thing),
      ["money", "mailbox"],
    );
    // Every give and take is in the operations ledger as an access change, with who and to whom.
    const ledger = yield* sql<{ operation: string; actor: string; target: string; status: string }>`
      SELECT operation, actor_id AS actor, target, status FROM avalon_operations
      WHERE org_id = ${orgId} AND mark = 'changesAccess' AND status = 'ok' ORDER BY at, op_id`;
    assert.deepStrictEqual(
      ledger.map(({ operation, actor }) => `${operation}:${actor}`).toSorted(),
      [
        `handovers.give:${person("co")}`,
        `handovers.give:${person("owner")}`,
        `handovers.give:${person("owner")}`,
        `handovers.takeBack:${person("owner")}`,
      ],
    );

    // Removed or made an owner, nothing they held by hand is left to come back.
    yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${person("zoya")}`;
    assert.isFalse(yield* Handovers.holds(orgId, person("zoya"), "mailbox", "sales-box"));
    yield* Handovers.forget(orgId, person("zoya"));
    yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${person("zoya")}`;
    assert.isFalse(yield* Handovers.holds(orgId, person("zoya"), "mailbox"));
    assert.strictEqual(
      yield* outcome(service.give(as("owner"), to("co", "books"))),
      "An owner already holds every one of these.",
    );
    assert.deepStrictEqual(yield* Handovers.heldBy(orgId, AvalonPersonId.make("nobody")), []);
    // One left from a mailbox since disconnected can still be taken back, never given.
    yield* service.give(as("owner"), to("ravi", "mailbox", "sales-box"));
    yield* sql`UPDATE avalon_connections SET removed_at = 2 WHERE connection_id = 'sales-box'`;
    assert.strictEqual(
      yield* outcome(service.give(as("owner"), to("zoya", "mailbox", "sales-box"))),
      "That isn't one of the company's shared mailboxes.",
    );
    yield* service.takeBack(as("owner"), to("ravi", "mailbox", "sales-box"));
    assert.isFalse(yield* Handovers.holds(orgId, person("ravi"), "mailbox", "sales-box"));
  }).pipe(Effect.provide(layer)),
);

it.effect("keeping the books includes seeing Money; Money taken back takes the books too", () =>
  Effect.gen(function* () {
    const { orgId, person } = yield* seedCompany("books", [
      { id: "owner", access: "owner" },
      { id: "zoya", access: "member" },
    ]);
    const service = yield* Handovers.AvalonHandovers;
    const owner = { orgId, personId: person("owner"), via: "rpc" as const };
    const zoya = (thing: "books" | "money") => ({ orgId, personId: person("zoya"), thing });
    const held = Effect.map(Handovers.heldBy(orgId, person("zoya")), (rows) =>
      rows.map(({ thing }) => thing),
    );

    yield* service.give(owner, zoya("books"));
    assert.deepStrictEqual(yield* held, ["money", "books"]);
    // Seeing Money alone records nothing: books taken back leaves Money on.
    yield* service.takeBack(owner, zoya("books"));
    assert.deepStrictEqual(yield* held, ["money"]);
    yield* service.give(owner, zoya("books"));
    yield* service.takeBack(owner, zoya("money"));
    assert.deepStrictEqual(yield* held, []);
    assert.isFalse(yield* Handovers.holds(orgId, person("zoya"), "books"));
    // The Team page's older places switch takes the books with Money too.
    yield* service.give(owner, zoya("books"));
    yield* Handovers.switchPlaces(orgId, person("zoya"), { money: false });
    assert.deepStrictEqual(yield* held, []);
  }).pipe(Effect.provide(layer)),
);
