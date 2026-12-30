import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { publishStarters, worksInTasks } from "../spaceEngine/tasks.testkit.ts";
import { sessionAudience } from "./sessionAudience.ts";

const orgId = AvalonOrgId.make("org");
const created = "2026-01-01T00:00:00.000Z";

// A chat of the owner and `members` teammates who work in Tasks.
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
    const owner = AvalonPersonId.make("owner");
    yield* publishStarters(orgId, owner);
    for (let i = 0; i < members; i++)
      yield* worksInTasks(orgId, AvalonPersonId.make(`mate-${i}`), owner);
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

it.effect("a chat wake reads the company's Spaces once for all its members", () =>
  Effect.gen(function* () {
    const few = yield* statementsFor(1);
    const many = yield* statementsFor(4);
    // Each member still costs four short reads: owner level, roles, where the changes are, the stamp.
    assert.strictEqual(many - few, 12);
  }),
);
