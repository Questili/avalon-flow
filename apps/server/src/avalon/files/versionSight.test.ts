// oxlint-disable effecttsgo/node-builtin-import -- a version's bytes are staged as a file on disk, as a save stages them.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe } from "@effect/vitest";
import type { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Success } from "effect/Effect";

import {
  confirm,
  failure,
  filesTest,
  itemOf,
  member,
  orgId,
  owner,
  setup,
} from "./files.testkit.ts";

// The review's P0-3: a version is seen and brought back only by who could see the file as it was
// when that version was written, or by the owner level, however sight widens afterwards.

const test = filesTest();
type T = Success<typeof setup>;

/** The file as it was, then written again; the second write's batch brings the first back. */
const twoVersions = Effect.fn("test.twoVersions")(function* (t: T, parentId: string, name: string) {
  const { files, upload, stateDir, sql } = t;
  const first = yield* upload(owner, parentId, name, "the confidential first version");
  const staged = NodePath.join(stateDir, `${name}.next`);
  NodeFS.writeFileSync(staged, "the redacted second version");
  const { own } = files;
  const batchId = own.newBatch();
  yield* own.lockedChange(
    Effect.gen(function* () {
      yield* own.replaceBytes(
        orgId,
        owner,
        batchId,
        yield* own.chainOf(orgId, first.id),
        yield* own.keepStoreFile(orgId, staged),
      );
    }),
  );
  const [write] = yield* sql<{ batchId: string }>`SELECT batch_id AS "batchId"
    FROM avalon_file_changes WHERE org_id = ${orgId} AND file_id = ${first.id} AND op = 'write'`;
  return { fileId: first.id, writeBatch: write!.batchId };
});

/** What Meera reaches of the file's history: its version lines, and bringing the first back. */
const history = Effect.fn("test.history")(function* (t: T, fileId: string, writeBatch: string) {
  const { files } = t;
  const lines = (yield* files.activity(orgId, member, { fileId, limit: 50 })).changes.filter(
    (line) => line.op === "make" || line.op === "write",
  );
  // A refusal here is "not found": whether there was a version to reach is no more said.
  const notFound = (refused: AvalonChatError) => {
    assert.strictEqual(refused.reason, "not_found");
    return false;
  };
  const undone = yield* files.undo(orgId, member, writeBatch).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (!undone) notFound(yield* failure(files.undo(orgId, member, writeBatch)));
  // Bring this back on the first version itself goes by the same rule as Undo of the write.
  const [made] = yield* t.sql<{ batchId: string }>`SELECT batch_id AS "batchId"
    FROM avalon_file_changes WHERE org_id = ${orgId} AND file_id = ${fileId} AND op = 'make'`;
  if (!undone)
    notFound(
      yield* failure(files.bringBack(orgId, member, fileId, `${made!.batchId}/make/${fileId}`)),
    );
  return { versions: lines.length, broughtBack: undone };
});

const ownerBringsBack = Effect.fn("test.ownerBringsBack")(function* (
  t: T,
  fileId: string,
  writeBatch: string,
) {
  const { files } = t;
  const lines = (yield* files.activity(orgId, owner, { fileId, limit: 50 })).changes.filter(
    (line) => line.op === "make" || line.op === "write",
  );
  assert.strictEqual(lines.length, 2, "the owner sees both versions");
  yield* confirm((plan) => files.undo(orgId, owner, writeBatch, plan));
});

describe("older versions after sight widened", () => {
  test("by the folder's owners-only mark lifted", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { files, roleOf } = t;
      const folder = itemOf(
        yield* files.makeFolder(orgId, owner, yield* roleOf("company"), "Board"),
      );
      itemOf(yield* files.setAudience(orgId, owner, folder.id, "owners"));
      const { fileId, writeBatch } = yield* twoVersions(t, folder.id, "Terms.txt");
      assert.isTrue(
        (yield* failure(files.get(orgId, member, { id: fileId }))).reason === "not_found",
      );
      yield* confirm((plan) => files.setAudience(orgId, owner, folder.id, "team", plan));
      // Meera sees the file now, but nothing written before she could.
      yield* files.get(orgId, member, { id: fileId });
      assert.deepStrictEqual(yield* history(t, fileId, writeBatch), {
        versions: 0,
        broughtBack: false,
      });
      yield* ownerBringsBack(t, fileId, writeBatch);
    }));

  test("by a move out of an owners-only folder", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { files, roleOf, widen } = t;
      const company = yield* roleOf("company");
      const folder = itemOf(yield* files.makeFolder(orgId, owner, company, "Board"));
      itemOf(yield* files.setAudience(orgId, owner, folder.id, "owners"));
      const { fileId, writeBatch } = yield* twoVersions(t, folder.id, "Terms.txt");
      yield* widen(owner, [fileId], company);
      yield* files.get(orgId, member, { id: fileId });
      assert.deepStrictEqual(yield* history(t, fileId, writeBatch), {
        versions: 0,
        broughtBack: false,
      });
      // The move is a change since the write, so the write is stale for anyone to undo; the
      // owner still sees both versions, and Meera is told only that there is nothing there.
      const lines = (yield* files.activity(orgId, owner, { fileId, limit: 50 })).changes.filter(
        (line) => line.op === "make" || line.op === "write",
      );
      assert.strictEqual(lines.length, 2);
      assert.strictEqual(
        (yield* failure(files.undo(orgId, owner, writeBatch))).reason,
        "invalid_state",
      );
      assert.strictEqual(
        (yield* failure(files.undo(orgId, member, writeBatch))).reason,
        "not_found",
      );
    }));

  test("by its client's label lifted", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { files, sql } = t;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${orgId}, 'clients', 'Clients', 'C', 1, 1)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, created_by_kind, created_by_id, origin_key, created_at, updated_at, state,
          sensitive)
        VALUES (${orgId}, 'c-label', 'clients', 'C-1', 'Harbourline', 'person', 'rhea', 'person',
          'rhea', 'test:c1', 1, 1, 'open', 1)`;
      const folder = yield* files.folderFor(orgId, "client:c-label");
      const { fileId, writeBatch } = yield* twoVersions(t, folder, "Terms.txt");
      assert.isTrue(
        (yield* failure(files.get(orgId, member, { id: fileId }))).reason === "not_found",
      );
      yield* sql`UPDATE avalon_records SET sensitive = 0 WHERE org_id = ${orgId} AND record_id = 'c-label'`;
      yield* files.get(orgId, member, { id: fileId });
      assert.deepStrictEqual(yield* history(t, fileId, writeBatch), {
        versions: 0,
        broughtBack: false,
      });
      yield* ownerBringsBack(t, fileId, writeBatch);
    }));

  test("by a teammate gaining Money", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { files, roleOf, sql } = t;
      const { fileId, writeBatch } = yield* twoVersions(t, yield* roleOf("money"), "Budget.txt");
      assert.isTrue(
        (yield* failure(files.get(orgId, member, { id: fileId }))).reason === "not_found",
      );
      yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE org_id = ${orgId} AND person_id = 'meera'`;
      yield* files.get(orgId, member, { id: fileId });
      assert.deepStrictEqual(yield* history(t, fileId, writeBatch), {
        versions: 0,
        broughtBack: false,
      });
      yield* ownerBringsBack(t, fileId, writeBatch);
    }));

  test("a version written while she could see the file stays hers to see and bring back", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { roleOf } = t;
      const { fileId, writeBatch } = yield* twoVersions(t, yield* roleOf("company"), "Notes.txt");
      assert.deepStrictEqual(yield* history(t, fileId, writeBatch), {
        versions: 2,
        broughtBack: true,
      });
    }));
});

describe("a copied file's versions", () => {
  /** A copy made in `folderId`, then written again by the owner. */
  const copyThenWrite = Effect.fn("test.copyThenWrite")(function* (t: T, folderId: string) {
    const { files, upload, stateDir, sql } = t;
    const original = yield* upload(owner, folderId, "Plan.txt", "the plan as copied");
    yield* files.copy(orgId, owner, [original.id], folderId);
    const [copy] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
      WHERE org_id = ${orgId} AND parent_id = ${folderId} AND file_id <> ${original.id}
        AND kind = 'file'`;
    const staged = NodePath.join(stateDir, "Plan.next");
    NodeFS.writeFileSync(staged, "the plan, revised");
    const { own } = files;
    const batchId = own.newBatch();
    yield* own.lockedChange(
      own.replaceBytes(
        orgId,
        owner,
        batchId,
        yield* own.chainOf(orgId, copy!.id),
        yield* own.keepStoreFile(orgId, staged),
      ),
    );
    return { fileId: copy!.id, writeBatch: batchId };
  });

  test("its first version is the copy, which a teammate who could open it brings back", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const company = yield* t.roleOf("company");
      const { fileId, writeBatch } = yield* copyThenWrite(t, company);
      const lines = (yield* t.files.activity(orgId, member, { fileId, limit: 50 })).changes;
      assert.deepStrictEqual(
        lines.filter((line) => line.op !== "label").map((line) => line.op),
        ["write", "copy"],
      );
      assert.strictEqual((yield* t.files.undo(orgId, member, writeBatch))._tag, "changed");
    }));

  test("a copy made while kept to the owners stays theirs after sight widens", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const { files, roleOf } = t;
      const folder = itemOf(
        yield* files.makeFolder(orgId, owner, yield* roleOf("company"), "Board"),
      );
      itemOf(yield* files.setAudience(orgId, owner, folder.id, "owners"));
      const { fileId, writeBatch } = yield* copyThenWrite(t, folder.id);
      yield* confirm((plan) => files.setAudience(orgId, owner, folder.id, "team", plan));
      yield* files.get(orgId, member, { id: fileId });
      const lines = (yield* files.activity(orgId, member, { fileId, limit: 50 })).changes;
      assert.deepStrictEqual(
        lines.filter((line) => line.op === "copy" || line.op === "write"),
        [],
      );
      assert.isTrue((yield* failure(files.undo(orgId, member, writeBatch))).reason === "not_found");
    }));
});
