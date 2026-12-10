// @effect-diagnostics nodeBuiltinImport:off -- reads Files' bytes on disk before and after the clear.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { KinAttachmentStore } from "../chat/KinAttachmentStore.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import { type ClearAllChatsReport, runClearInTransaction } from "../chat/clearAllChats.ts";
import { applySweep, planSweep } from "../chat/sweepFiles.ts";
import { filesTest, itemOf, orgId, owner, setup } from "./files.testkit.ts";

// The host's one-time clear of every chat meets Files: Files are business data, so the clear
// leaves Files' files, versions, copies and history as they were (only an open "Who can see it"
// question goes with the chats), and its dry run says so.

const test = filesTest();
const FILES_TABLES = ["kin_files", "kin_file_changes", "kin_file_copies", "kin_files_trash_kept"];

/** Every file under `dir`, by its place: which inode it is, how many names it has, its bytes. */
const disk = (dir: string) => {
  const out: Record<string, { ino: number; nlink: number; sha256: string }> = {};
  const walk = (at: string) => {
    for (const entry of NodeFS.readdirSync(at, { withFileTypes: true })) {
      const path = NodePath.join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const info = NodeFS.statSync(path);
        out[NodePath.relative(dir, path)] = {
          ino: info.ino,
          nlink: info.nlink,
          sha256: NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex"),
        };
      }
    }
  };
  walk(dir);
  return out;
};

describe("the one-time chat clear on a company with Files", () => {
  test("techlead round three: leaves Files' files, versions, copies and history as they were, takes an open plan, and its dry run says so", () =>
    Effect.gen(function* () {
      const { files, sql, upload, roleOf, stateDir } = yield* setup;
      const company = yield* roleOf("company");
      const group = "4f2a7c1e-0000-4000-8000-00000000a11c";
      const folder = itemOf(yield* files.makeFolder(orgId, owner, company, "Launch"));
      const poster = yield* upload(owner, folder.id, "Poster.txt", "The first poster.");
      // A second version: the first is kept as its restore copy, a hard link as Files makes it.
      const staged = NodePath.join(stateDir, "Poster.next");
      NodeFS.writeFileSync(staged, "The second poster.");
      const batch = files.own.newBatch();
      yield* files.own.lockedChange(
        files.own.replaceBytes(
          orgId,
          owner,
          batch,
          yield* files.own.chainOf(orgId, poster.id),
          staged,
        ),
      );
      NodeFS.rmSync(staged);
      const old = yield* upload(owner, folder.id, "Old plan.txt", "An old plan.");
      yield* files.trash(orgId, owner, [old.id]);
      // A group the clear deletes, which a change in Files says it was made from.
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES (${group}, ${orgId}, 'team_group', 'Launch plans', 1, '2026-11-03T00:00:00Z')`;
      yield* sql`INSERT INTO kin_messages (org_id, chat_id, message_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES (${orgId}, ${group}, 'launch-1', 1, 'system', 'member', 'system', 'Here is the poster',
          '[]', 'posted', '2026-11-03T00:00:00Z')`;
      yield* sql`UPDATE kin_file_changes SET chat_id = ${group}
        WHERE org_id = ${orgId} AND file_id = ${poster.id} AND op = 'make'`;
      // The first poster was also posted in that group: the chat's file and Files' restore copy
      // are one file with two names, as when Files keeps a copy of a file that stays in a chat.
      const [first] = yield* sql<{ id: string }>`SELECT c.attachment_id AS id
        FROM kin_file_copies c JOIN kin_file_changes h ON h.org_id = c.org_id
          AND h.after_sha = c.sha256 AND h.file_id = ${poster.id} AND h.op = 'make'
        WHERE c.org_id = ${orgId}`;
      const attachments = NodePath.join(stateDir, "attachments");
      const chatPhoto = "kin-chat-00000000-0000-4000-8000-00000000c1a7-txt";
      NodeFS.linkSync(
        NodePath.join(attachments, `${first!.id}.txt`),
        NodePath.join(attachments, `${chatPhoto}.txt`),
      );
      yield* sql`INSERT INTO kin_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${chatPhoto}, ${orgId}, ${group}, 'launch-1')`;
      // A "Who can see it" question still open: it goes with the chats.
      yield* sql`INSERT INTO kin_file_plans (org_id, plan_id, person_id, ask, seal, made_at,
          expires_at)
        VALUES (${orgId}, 'plan-open', ${owner.personId}, 'move', 'seal', 0, 9999999999999)`;
      const plans = sql`SELECT 1 FROM kin_file_plans WHERE org_id = ${orgId}`;

      const rows = Effect.fn("test.rows")(function* () {
        const out: Record<string, unknown> = {};
        for (const table of FILES_TABLES)
          out[table] = yield* sql`SELECT * FROM ${sql(table)} ORDER BY rowid`;
        return out;
      });
      const rowsBefore = yield* rows();
      const diskBefore = disk(stateDir);
      const copies = yield* sql<{ id: string }>`SELECT attachment_id AS id FROM kin_file_copies
        WHERE org_id = ${orgId} ORDER BY attachment_id`;
      assert.isAbove(copies.length, 1);
      assert.strictEqual(diskBefore[`attachments/${first!.id}.txt`]?.nlink, 2);
      assert.lengthOf(yield* sql`SELECT 1 FROM kin_files WHERE trashed_at IS NOT NULL`, 1);

      // The dry run: the clear in its transaction, every check run, then rolled back.
      const dry = yield* runClearInTransaction(orgId, (report) => Effect.fail(report)).pipe(
        Effect.flip,
        Effect.provide(Repository.layer),
      );
      if (!("groupPointersLeft" in dry)) return assert.fail(`not the dry run's report: ${dry}`);
      const report: ClearAllChatsReport = dry;
      assert.strictEqual(report.groupsDeleted, 1);
      assert.deepStrictEqual(report.groupPointersLeft, { "kin_file_changes.chat_id": 1 });
      for (const one of report.tables.filter((row) => FILES_TABLES.includes(row.table)))
        assert.strictEqual(one.after, one.before, one.table);
      assert.deepInclude(report.tables, { table: "kin_file_plans", before: 1, after: 0 });
      assert.deepStrictEqual(yield* rows(), rowsBefore);
      assert.lengthOf(yield* plans, 1);

      // The clear itself.
      yield* runClearInTransaction(orgId, () => Effect.void).pipe(Effect.provide(Repository.layer));
      assert.lengthOf(yield* sql`SELECT 1 FROM kin_chats WHERE chat_id = ${group}`, 0);
      assert.deepStrictEqual(yield* rows(), rowsBefore);
      assert.deepStrictEqual(disk(stateDir), diskBefore);
      assert.lengthOf(yield* plans, 0);
      // The sweep after it, as the command runs it: only the chat's name for the poster's bytes
      // is named by nothing now; every restore copy stays, and Files' copy stays whole.
      const sweep = Layer.mergeAll(
        NodeServices.layer,
        Layer.mock(KinAttachmentStore)({ stored: () => Effect.succeed([]) }),
      );
      const plan = yield* planSweep(attachments).pipe(Effect.provide(sweep));
      assert.deepStrictEqual(
        plan.remove.map((one) => one.id),
        [chatPhoto],
      );
      const swept = yield* applySweep(plan, {
        present: () => Effect.succeed(true),
        same: () => Effect.succeed(true),
      }).pipe(Effect.provide(sweep));
      assert.deepStrictEqual(swept, { removed: 1, missing: [], differs: undefined });
      assert.isFalse(NodeFS.existsSync(NodePath.join(attachments, `${chatPhoto}.txt`)));
      assert.deepStrictEqual(yield* rows(), rowsBefore);
      const copyOnDisk = `attachments/${first!.id}.txt`;
      assert.deepStrictEqual(disk(stateDir)[copyOnDisk], {
        ...diskBefore[copyOnDisk]!,
        nlink: 1,
      });
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: poster.id })).item.name,
        "Poster.txt",
      );
    }));
});
