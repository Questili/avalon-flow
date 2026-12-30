import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as CompanySettings from "./AvalonCompanySettings.ts";

const orgId = AvalonOrgId.make("tidewater-freight");
const person = (id: string): PersonIdentity => ({
  _tag: "person",
  orgId,
  personId: AvalonPersonId.make(id),
});
const owner = person("rhea");
const coOwner = person("meera");
const member = person("zoya");

const layer = CompanySettings.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* CompanySettings.AvalonCompanySettings;
  const createdAt = "1970-01-01T00:00:00.000Z";
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
    VALUES (${orgId}, 'Tidewater Freight', ${createdAt})`;
  yield* sql`INSERT INTO avalon_people
    (person_id, org_id, handle, display_name, created_at, access) VALUES
      (${owner.personId}, ${orgId}, 'rhea', 'Rhea', ${createdAt}, 'owner'),
      (${coOwner.personId}, ${orgId}, 'meera', 'Meera', ${createdAt}, 'co_owner'),
      (${member.personId}, ${orgId}, 'zoya', 'Zoya', ${createdAt}, 'member')`;
  return { sql, settings };
});

it.effect("reads defaults and saved scheduled-run caps by the person's access", () =>
  Effect.gen(function* () {
    const { settings } = yield* setup;
    assert.strictEqual(yield* settings.scheduledRunCap(member), 20);
    assert.strictEqual(yield* settings.scheduledRunCap(owner), 60);
    assert.strictEqual(yield* settings.scheduledRunCap(coOwner), 60);

    yield* settings.set([owner], { orgId, rev: 0, key: "scheduledRunMemberDailyCap", value: 12 });
    yield* settings.set([coOwner], { orgId, rev: 1, key: "scheduledRunOwnerDailyCap", value: 75 });
    assert.strictEqual(yield* settings.scheduledRunCap(member), 12);
    assert.strictEqual(yield* settings.scheduledRunCap(owner), 75);
    assert.strictEqual(yield* settings.scheduledRunCap(coOwner), 75);
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses scheduled-run caps outside the bounds without advancing the revision", () =>
  Effect.gen(function* () {
    const { settings } = yield* setup;
    for (const key of ["scheduledRunMemberDailyCap", "scheduledRunOwnerDailyCap"] as const) {
      for (const value of [0, 121]) {
        const failure = yield* Effect.flip(settings.set([owner], { orgId, rev: 0, key, value }));
        assert.include(failure, { _tag: "AvalonChatError", reason: "invalid_state" });
      }
    }
    assert.strictEqual((yield* settings.get(orgId)).rev, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("falls back to scheduled-run defaults for a corrupt settings document", () =>
  Effect.gen(function* () {
    const { sql, settings } = yield* setup;
    yield* sql`INSERT INTO avalon_company_settings (org_id, settings_json, rev) VALUES (${orgId}, '{', 1)`;
    assert.strictEqual(yield* settings.scheduledRunCap(member), 20);
    assert.strictEqual(yield* settings.scheduledRunCap(coOwner), 60);
  }).pipe(Effect.provide(layer)),
);
