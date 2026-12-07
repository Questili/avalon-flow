import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../../config.ts";
import { KinDocMirror } from "./docMirror.ts";
import { filesTest, orgId, rhea, setup } from "./files.testkit.ts";
import * as KinFiles from "./KinFiles.ts";

const test = filesTest();

test("Docs returns from a healthy commit after Files has the version, and a rollback files nothing", () =>
  Effect.gen(function* () {
    const { sql, stateDir } = yield* setup;
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'docs', 'Docs', 'D', 1)`;
    const seed = (id: string, key: string) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state)
        VALUES (${orgId}, ${id}, 'docs', ${key}, 'Brief', 'person', ${rhea}, 'person', ${`doc:${id}`}, 1, 1, 'open')`;
        yield* sql`INSERT INTO kin_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
          summary, operations_json, actor_kind, actor_id, via, origin_key, created_at)
        VALUES (${orgId}, ${id}, 1, 'markdown', 'A test brief.', 'Brief', 'created', 'Made', '[]',
          'person', ${rhea}, 'owner', ${`doc:${id}:1`}, 1)`;
      });
    const mirrored = (recordId: string) =>
      sql<{ version: number }>`SELECT doc_version AS version FROM kin_files
        WHERE org_id = ${orgId} AND record_id = ${recordId}`;
    yield* Effect.gen(function* () {
      const mirror = yield* KinDocMirror;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* seed("d1", "D-1");
          yield* mirror.written(orgId, "d1");
          assert.lengthOf(yield* mirrored("d1"), 0);
        }),
      );
      assert.deepStrictEqual(yield* mirrored("d1"), [{ version: 1 }]);
      const transaction = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* seed("d2", "D-2");
            yield* mirror.written(orgId, "d2");
            return yield* Effect.fail("rollback");
          }),
        )
        .pipe(Effect.result);
      assert.strictEqual(transaction._tag, "Failure");
      assert.lengthOf(yield* mirrored("d2"), 0);
    }).pipe(
      Effect.provide(
        KinFiles.layer.pipe(
          Layer.provide(
            ServerConfig.layerTest(process.cwd(), stateDir).pipe(Layer.provide(NodeServices.layer)),
          ),
          Layer.provide(
            ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_FILES_ENABLED: true })),
          ),
        ),
      ),
    );
  }));
