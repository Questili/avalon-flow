import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { shellFor, shellsFor } from "../shell/listSections.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { sessionAudience } from "./sessionAudience.ts";

const orgId = AvalonOrgId.make("org");
const created = "2026-01-01T00:00:00.000Z";

// A chat of `members` teammates who see money, a team list, and a list with Money on whose
// entries none of them sees, both shown as sections.
const seed = (members: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', ${created})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_money)
      VALUES ('owner', ${orgId}, 'owner', 'Owner', ${created}, 'owner', 1)`;
    yield* scopesNamed(orgId);
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES ('chat', ${orgId}, 'project_group', 0, ${created})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('owner-member', ${orgId}, 'chat', 'person', 'owner', 'owner', ${created})`;
    for (let i = 0; i < members; i++) {
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_money)
        VALUES (${`mate-${i}`}, ${orgId}, ${`mate${i}`}, ${`Mate ${i}`}, ${created}, 'member', 1)`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${`mate-member-${i}`}, ${orgId}, 'chat', 'person', ${`mate-${i}`}, 'member', ${created})`;
    }
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, definition_json, created_at)
      VALUES (${orgId}, 'rentals', 'Rentals', 'REN', 0, '{"sensitive":false}', 0),
        (${orgId}, 'bookings', 'Bookings', 'BK', 0, '{"sensitive":false,"team":true,"teamSince":0}', 0)`;
    yield* scopesNamed(orgId);
    yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
      VALUES (${orgId}, ${JSON.stringify([
        { id: "list:rentals", on: true, dock: false },
        { id: "list:bookings", on: true, dock: false },
      ])}, 1, 'owner', 0)`;
    yield* scopesNamed(orgId);
    for (let i = 0; i < 20; i++)
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_at, updated_at, created_by_kind, created_by_id, origin_key)
        VALUES (${orgId}, ${`rental-${i}`}, 'rentals', ${`REN-${i}`}, 'Flat', 'person', 'owner', 0, 0,
          'person', 'owner', ${`rental-${i}`})`;
    yield* scopesNamed(orgId);
  });

const statementsFor = (members: number) =>
  Effect.gen(function* () {
    yield* seed(members);
    const ran = yield* Ref.make(0);
    const digest = yield* sessionAudience(orgId, "chat").pipe(
      Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Ref.update(ran, (n) => n + 1).pipe(Effect.as(statement)),
      ),
    );
    assert.isString(digest);
    return yield* Ref.get(ran);
  }).pipe(Effect.provide(makeMigratedSqliteLayer()));

it.effect("a chat wake reads list sections once for all its members", () =>
  Effect.gen(function* () {
    const few = yield* statementsFor(1);
    const many = yield* statementsFor(4);
    // What still costs one read per member is their link-access stamp, nothing of the sections.
    assert.strictEqual(many - few, 3);
  }),
);

it.effect("each viewer's shell read together is the shell read alone", () =>
  Effect.gen(function* () {
    yield* seed(2);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'mate-1'`;
    yield* scopesNamed(orgId);
    yield* sql`UPDATE avalon_records SET team_shared = 1 WHERE record_id = 'rental-3'`;
    yield* scopesNamed(orgId);
    const viewers = [
      AVALON_OWNER_LEVEL,
      viewerOfPeople([AvalonPersonId.make("mate-0")]),
      viewerOfPeople([AvalonPersonId.make("mate-1")]),
      viewerOfPeople([AvalonPersonId.make("mate-0"), AvalonPersonId.make("mate-1")]),
      viewerOfPeople([]),
    ];
    const together = yield* shellsFor(orgId, viewers);
    const alone = yield* Effect.forEach(viewers, (viewer) => shellFor(orgId, viewer));
    assert.deepStrictEqual(together, alone);
    const lists = together.map(({ sections }) =>
      sections.map(({ id }) => id).filter((id) => id.startsWith("list:")),
    );
    assert.deepStrictEqual(lists, [
      ["list:rentals", "list:bookings"],
      ["list:rentals", "list:bookings"],
      ["list:bookings"],
      ["list:bookings"],
      ["list:bookings"],
    ]);
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

it.effect("a chat of hundreds reads the same sections as each member alone", () =>
  Effect.gen(function* () {
    yield* seed(400);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_records SET team_shared = 1 WHERE record_id = 'rental-3'`;
    yield* scopesNamed(orgId);
    yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'mate-399'`;
    yield* scopesNamed(orgId);
    const viewers = [
      AVALON_OWNER_LEVEL,
      ...Array.from({ length: 400 }, (_, i) => viewerOfPeople([AvalonPersonId.make(`mate-${i}`)])),
    ];
    const together = yield* shellsFor(orgId, viewers);
    const listsOf = (shell: (typeof together)[number]) =>
      shell.sections.map(({ id }) => id).filter((id) => id.startsWith("list:"));
    for (const index of [0, 1, 16, 17, 200, 399, 400])
      assert.deepStrictEqual(together[index], yield* shellFor(orgId, viewers[index]!), `${index}`);
    assert.deepStrictEqual(listsOf(together[399]!), ["list:rentals", "list:bookings"]);
    assert.deepStrictEqual(listsOf(together[400]!), ["list:bookings"]);
    assert.isString(yield* sessionAudience(orgId, "chat"));
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);
