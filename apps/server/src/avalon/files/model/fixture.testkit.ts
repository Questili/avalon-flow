// oxlint-disable effecttsgo/node-builtin-import -- Tests point a restart at the same temporary stores.
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { make } from "../AvalonFiles.ts";
import { member, meera, orgId, owner, rhea, setup } from "../files.testkit.ts";

export const database = () =>
  AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })));

export const fixture = Effect.gen(function* () {
  const sample = yield* setup;
  const { stateDir, sql } = sample;
  const attachmentsDir = NodePath.join(stateDir, "attachments");
  const restart = make({ stateDir, attachmentsDir }).pipe(Effect.provide(sample.blobs));
  const addDoc = Effect.gen(function* () {
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'docs', 'Docs', 'D', 1)`;
    yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
        owner_id, created_by_kind, origin_key, created_at, updated_at, state, team_shared, fields_json)
      VALUES (${orgId}, 'brief', 'docs', 'D-1', 'Brief', 'person', ${rhea}, 'person',
        'seed:brief', 1, 1, 'open', 1, '{"home":"company"}')`;
  });
  const saveDoc = (actor: "owner" | "member", version: number, text: string) =>
    sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
        summary, operations_json, actor_kind, actor_id, via, origin_key, created_at)
      VALUES (${orgId}, 'brief', ${version}, 'markdown', ${text}, 'Brief', 'created', 'Draft',
        '[]', 'person', ${actor === "owner" ? rhea : meera}, 'owner', ${`seed:brief:${version}`}, ${version})`;
  return { ...sample, attachmentsDir, restart, addDoc, saveDoc };
});

export type Fixture = Effect.Success<typeof fixture>;

export const actors = { owner, member } as const;
