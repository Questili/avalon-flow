import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { failure, filesTest, itemOf, member, orgId, owner, setup } from "./files.testkit.ts";

const test = filesTest();

test("Empty Trash deletes what was trashed and what is under it, and nothing else", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload, textOf } = yield* setup;
    const company = yield* roleOf("company");
    const box = itemOf(yield* files.makeFolder(orgId, owner, company, "Box"));
    const doomed = yield* upload(owner, box.id, "Doomed.txt", "known");
    const nested = itemOf(yield* files.makeFolder(orgId, owner, box.id, "Nested"));
    const child = yield* upload(owner, nested.id, "Known.txt", "inside the box");
    yield* files.trash(orgId, owner, [doomed.id]);
    const live = yield* upload(owner, company, "Live.txt", "live bytes");
    yield* files.trash(orgId, owner, [box.id]);
    const page = yield* files.list(orgId, owner, { view: "trash" });
    assert.sameMembers(
      page.items.map((item) => item.id),
      [box.id, doomed.id],
    );
    assert.deepStrictEqual(
      yield* files.emptyTrash(orgId, owner, page.items.length, page.trashRevision),
      {
        removed: 2,
      },
    );
    assert.isUndefined(yield* files.bytesFor(orgId, owner, doomed.id));
    assert.isUndefined(yield* files.bytesFor(orgId, owner, child.id));
    assert.strictEqual(
      (yield* failure(files.get(orgId, owner, { id: nested.id }))).reason,
      "not_found",
    );
    assert.isEmpty((yield* files.list(orgId, owner, { view: "trash" })).items);
    assert.isUndefined((yield* files.get(orgId, owner, { id: live.id })).item.trashed);
    assert.strictEqual(yield* textOf(live.id), "live bytes");
    assert.isDefined(yield* files.bytesFor(orgId, member, live.id));
  }));

test("Empty Trash cannot remove beyond the page an owner was shown", () =>
  Effect.gen(function* () {
    const { files, roleOf, sql } = yield* setup;
    const company = yield* roleOf("company");
    yield* sql`WITH RECURSIVE seq(n) AS (
        SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 502
      )
      INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
        disk_name, disk_key, created_at, changed_at, changed_by_kind, trashed_at)
      SELECT ${orgId}, 'F-' || (10000 + n), 10000 + n, 'file', ${company},
        'Test ' || n, 'test ' || n, 'Test ' || n, 'test ' || n, 0, 0, 'system', n
      FROM seq`;
    yield* sql`UPDATE avalon_files SET parent_id = 'F-9999999999'
      WHERE org_id = ${orgId} AND file_id = 'F-10502'`;
    const page = yield* files.list(orgId, owner, { view: "trash" });
    assert.lengthOf(page.items, 500);
    assert.strictEqual(
      (yield* failure(files.emptyTrash(orgId, owner, 501, page.trashRevision))).reason,
      "invalid_state",
    );
    assert.deepStrictEqual(
      yield* files.emptyTrash(orgId, owner, page.items.length, page.trashRevision),
      {
        removed: 500,
      },
    );
    const remaining = yield* files.list(orgId, owner, { view: "trash" });
    assert.deepStrictEqual(
      remaining.items.map((item) => item.id),
      ["F-10001"],
    );
  }));

test("Empty Trash refuses a different file even when the confirmed count is unchanged", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload, textOf } = yield* setup;
    const company = yield* roleOf("company");
    const first = yield* upload(owner, company, "First.txt", "one");
    const second = yield* upload(owner, company, "Second.txt", "two");
    yield* files.trash(orgId, owner, [first.id]);
    const confirmed = yield* files.list(orgId, owner, { view: "trash" });
    assert.strictEqual(
      (yield* failure(files.emptyTrash(orgId, owner, 1, undefined))).reason,
      "invalid_state",
    );
    yield* files.restore(orgId, owner, [first.id]);
    yield* files.trash(orgId, owner, [second.id]);
    const stale = yield* failure(
      files.emptyTrash(orgId, owner, confirmed.items.length, confirmed.trashRevision),
    );
    assert.strictEqual(stale.reason, "invalid_state");
    yield* files.restore(orgId, owner, [second.id]);
    assert.strictEqual(yield* textOf(first.id), "one");
    assert.strictEqual(yield* textOf(second.id), "two");
  }));
