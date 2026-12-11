// @effect-diagnostics nodeBuiltinImport:off -- These cases remove a stored blob under the service.
import * as NodeFS from "node:fs";

import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { DAY, orgId, owner } from "./files.testkit.ts";
import { database, fixture } from "./model/fixture.testkit.ts";

const fresh = database();

const liveBrief = Effect.gen(function* () {
  const sample = yield* fixture;
  yield* sample.addDoc;
  yield* sample.saveDoc("owner", 1, "First draft");
  assert.isTrue(yield* sample.files.syncDoc(orgId, "brief"));
  return sample;
});

it.effect("keeps recent Trash after a sudden wall-clock jump", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DAY);
    const { files, roleOf, upload } = yield* fixture;
    const company = yield* roleOf("company");
    const item = yield* upload(owner, company, "Draft.txt", "Draft to restore");
    yield* files.trash(orgId, owner, [item.id]);
    yield* files.sweep(orgId);
    yield* TestClock.adjust(2 * DAY);
    yield* files.sweep(orgId).pipe(
      Effect.updateService(Clock.Clock, (clock) => ({
        ...clock,
        currentTimeMillis: Effect.succeed(366 * DAY),
      })),
    );
    const trash = yield* files.list(orgId, owner, { view: "trash" });
    assert.include(
      trash.items.map(({ id }) => id),
      item.id,
    );
  }).pipe(Effect.provide(fresh)),
);

// A host restored without part of its blob store: the check names each file whose bytes are gone.
it.effect("reports a file whose stored bytes are missing", () =>
  Effect.gen(function* () {
    const { files, restart, roleOf, upload } = yield* fixture;
    const company = yield* roleOf("company");
    const item = yield* upload(owner, company, "Draft.txt", "Draft in the store");
    const copy = yield* files.bytesFor(orgId, owner, item.id);
    assert(copy !== undefined && "path" in copy);
    NodeFS.unlinkSync(copy.path);
    const restarted = yield* restart;
    assert.isUndefined(yield* restarted.bytesFor(orgId, owner, item.id));
    const report = yield* restarted.check(orgId, owner);
    assert.deepStrictEqual(
      report.problems.map(({ id, problem }) => [id, problem]),
      [[item.id, "missing"]],
    );
  }).pipe(Effect.provide(fresh)),
);

// A person files a doc in a different home and then opens Files: its file has moved there.
it.effect("moves a doc's file when its Docs home changes, its bytes read from Docs", () =>
  Effect.gen(function* () {
    const { files, sql, textOf, roleOf } = yield* liveBrief;
    yield* sql`UPDATE kin_records SET fields_json = '{"home":"unfiled"}'
      WHERE org_id = ${orgId} AND record_id = 'brief'`;
    yield* files.syncDoc(orgId, "brief");
    const [row] = yield* sql<{ id: string; parent: string }>`SELECT file_id AS id,
        parent_id AS parent FROM kin_files WHERE org_id = ${orgId} AND record_id = 'brief'`;
    assert.strictEqual(row?.parent, yield* roleOf("unfiled"));
    assert.strictEqual(yield* textOf(row!.id), "First draft");
    const copies = yield* sql`SELECT 1 FROM kin_file_copies WHERE org_id = ${orgId}`;
    assert.isEmpty(copies, "a doc's bytes stay in Docs");
  }).pipe(Effect.provide(fresh)),
);
