// oxlint-disable effecttsgo/node-builtin-import -- These cases remove a stored blob under the service.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { DAY, failure, itemOf, noPlace, orgId, owner } from "./files.testkit.ts";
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
    yield* sql`UPDATE avalon_docs SET fields_json = '{"home":"unfiled"}'
      WHERE org_id = ${orgId} AND record_id = 'brief'`;
    yield* files.syncDoc(orgId, "brief");
    const [row] = yield* sql<{ id: string; parent: string }>`SELECT file_id AS id,
        parent_id AS parent FROM avalon_files WHERE org_id = ${orgId} AND record_id = 'brief'`;
    assert.strictEqual(row?.parent, yield* roleOf("unfiled"));
    assert.strictEqual(yield* textOf(row!.id), "First draft");
    const copies = yield* sql`SELECT 1 FROM avalon_file_copies WHERE org_id = ${orgId}`;
    assert.isEmpty(copies, "a doc's bytes stay in Docs");
  }).pipe(Effect.provide(fresh)),
);

it.effect("refuses an entire folder copy if a file is missing or damaged", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload } = yield* fixture;
    const company = yield* roleOf("company");
    const unfiled = yield* roleOf("unfiled");
    const folder = itemOf(yield* files.makeFolder(orgId, owner, company, "Papers"));
    yield* upload(owner, folder.id, "Good.txt", "good");
    const bad = yield* upload(owner, folder.id, "Lost.txt", "lost");
    const stored = yield* files.bytesFor(orgId, owner, bad.id);
    assert(stored !== undefined && "path" in stored);
    const before = yield* files.list(orgId, owner, { folderId: unfiled });
    for (const damage of [
      () => NodeFS.writeFileSync(stored.path, "xxxx"),
      () => NodeFS.unlinkSync(stored.path),
    ]) {
      damage();
      assert.strictEqual(
        (yield* failure(files.copy(orgId, owner, [folder.id], unfiled))).reason,
        "invalid_state",
      );
      assert.deepStrictEqual(
        (yield* files.list(orgId, owner, { folderId: unfiled })).items,
        before.items,
      );
    }
  }).pipe(Effect.provide(fresh)),
);

it.effect("opens only a verified copy of a missing attachment at this Doc version", () =>
  Effect.gen(function* () {
    const { files, sql, textOf, attachmentsDir, addDoc, saveDoc } = yield* fixture;
    yield* addDoc;
    yield* saveDoc("owner", 1, "");
    const payload = "%PDF invented brief";
    const sha256 = NodeCrypto.createHash("sha256").update(payload).digest("hex");
    const restoreId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000102-pdf`;
    const file = {
      attachmentId: `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000101-pdf`,
      name: "Brief.pdf",
      mimeType: "application/pdf",
      bytes: payload.length,
      sha256,
      pages: 1,
      recipe: null,
      inputsHash: "invented",
      workerId: "worker-invented",
      number: null,
      draft: true,
    };
    yield* sql`UPDATE avalon_doc_versions SET body_kind = 'file', file_json = ${JSON.stringify(file)}
      WHERE org_id = ${orgId} AND record_id = 'brief' AND version = 1`;
    yield* files.syncDoc(orgId, "brief");
    const [doc] = yield* sql<{
      id: string;
    }>`SELECT file_id AS id FROM avalon_files WHERE org_id = ${orgId} AND record_id = 'brief'`;
    const id = doc!.id;
    yield* sql`INSERT INTO avalon_file_copies(org_id,sha256,attachment_id,bytes,made_at) VALUES (${orgId},${sha256},${restoreId},${payload.length},1)`;
    NodeFS.mkdirSync(attachmentsDir, { recursive: true });
    const path = NodePath.join(attachmentsDir, `${restoreId}.pdf`);
    NodeFS.writeFileSync(path, payload);
    assert.strictEqual(yield* textOf(id), payload);
    assert.isDefined((yield* files.get(orgId, owner, { id })).open);
    assert.isUndefined(yield* files.bytesFor(orgId, noPlace, id));
    NodeFS.writeFileSync(path, "x".repeat(payload.length));
    assert.isUndefined(yield* textOf(id));
    NodeFS.writeFileSync(path, payload);
    yield* sql`UPDATE avalon_files SET doc_version = 2 WHERE org_id = ${orgId} AND file_id = ${id}`;
    assert.isUndefined(yield* textOf(id));
  }).pipe(Effect.provide(fresh)),
);
