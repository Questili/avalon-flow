// oxlint-disable effecttsgo/node-builtin-import -- the tests look at the real tree Avalon writes, in a fresh temp folder.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe } from "@effect/vitest";
import { AvalonChatId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { addRecord, keepRecord, openStudio } from "../access/studio.testkit.ts";
import { createAttachmentId, resolveAttachmentPathById } from "../../attachmentStore.ts";
import { OUTSIDE_REFUSAL } from "../lead/OutsideContent.ts";
import { withBlobRefGuard } from "../storage/BlobRefs.ts";
import { ASK_OWNER, type FilesActor } from "./AvalonFiles.ts";
import { isBlobCopy } from "./stored.ts";
import {
  orgId,
  rhea,
  ravi,
  meera,
  kai,
  finance,
  owner,
  ownerByApiKey,
  coOwner,
  member,
  noPlace,
  agent,
  teamAgent,
  key,
  system,
  DAY,
  itemOf,
  batchOf,
  confirm,
  failure,
  setup,
  shown,
  planOf,
  filesTest,
} from "./files.testkit.ts";

const test = filesTest();

describe("AvalonFiles", () => {
  test("a file opens for its folder's whole team or the owners, never for a named list", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const top = yield* files.list(orgId, owner, {});
      assert.deepStrictEqual(
        top.items.map((item) => [item.name, item.audience]),
        [
          ["Clients", "team"],
          ["Company", "team"],
          ["From mail", "owners"],
          ["Money", "owners"],
          ["Unfiled", "team"],
        ],
      );
      // A teammate with Files sees the team's folders; without the place, nothing at all.
      const mine = yield* files.list(orgId, member, {});
      assert.deepStrictEqual(
        mine.items.map((item) => item.name),
        ["Clients", "Company", "Unfiled"],
      );
      assert.strictEqual((yield* failure(files.list(orgId, noPlace, {}))).reason, "not_found");
      assert.deepStrictEqual(
        (yield* files.list(orgId, coOwner, {})).items.map((item) => item.name),
        top.items.map((item) => item.name),
      );
      // A file's own label keeps it to the owners; clearing it opens it to the folder's team again.
      const company = yield* roleOf("company");
      const bands = yield* upload(owner, company, "Pay bands.txt", "bands");
      assert.strictEqual(bands.audience, "team");
      const labelled = itemOf(yield* files.label(orgId, owner, bands.id, "owners"));
      assert.deepStrictEqual([labelled.audience, labelled.narrower], ["owners", true]);
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: bands.id }))).reason,
        "not_found",
      );
      itemOf(yield* confirm((plan) => files.label(orgId, owner, bands.id, null, plan)));
      assert.strictEqual(
        (yield* files.get(orgId, member, { id: bands.id })).item.name,
        "Pay bands.txt",
      );
      // A shared turn opens only what every person behind it may.
      const both: FilesActor = {
        _tag: "agent",
        agentId: "lead",
        people: [rhea, kai],
        wakeupId: "t",
      };
      assert.strictEqual(
        (yield* failure(files.get(orgId, both, { id: bands.id }))).reason,
        "not_found",
      );
    }));

  test("Money is the owners': a teammate can't list it, open in it, name in it, or tell a file is there", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      const money = yield* roleOf("money");
      const company = yield* roleOf("company");
      const invoices = yield* roleOf("money.invoices");
      const invoice = yield* upload(owner, invoices, "INV-7 Harbourline.txt", "120.00");
      const missing = "F-99999";
      const reasons = [
        yield* failure(files.list(orgId, member, { folderId: money })),
        yield* failure(files.get(orgId, member, { id: invoice.id })),
        yield* failure(files.get(orgId, member, { id: missing })),
        yield* failure(files.get(orgId, member, { path: "Money/Invoices/INV-7 Harbourline.txt" })),
        yield* failure(files.get(orgId, member, { path: "Money/Nothing here.txt" })),
        yield* failure(files.trash(orgId, member, [invoice.id])),
        yield* failure(files.rename(orgId, member, invoice.id, "x.txt")),
        yield* failure(files.move(orgId, member, [invoice.id], company)),
        yield* failure(files.move(orgId, member, [company], money)),
        yield* failure(files.makeFolder(orgId, member, money, "Mine")),
        yield* failure(files.activity(orgId, member, { folderId: money })),
      ];
      // Every one reads the same as a file that doesn't exist: never "not allowed".
      assert.deepStrictEqual(
        reasons.map((error) => [error.reason, error.message]),
        reasons.map(() => ["not_found", "Avalon Flow couldn't find that file."]),
      );
      assert.deepStrictEqual((yield* files.search(orgId, member, "Harbourline")).hits, []);
      assert.lengthOf((yield* files.search(orgId, owner, "harbourline")).hits, 1);
      // Who sent it finds it too, with any words of its name, and still only for who may open it.
      assert.lengthOf((yield* files.search(orgId, owner, "rhea harbourline")).hits, 1);
      assert.lengthOf((yield* files.search(orgId, owner, "meera harbourline")).hits, 0);
      assert.deepStrictEqual((yield* files.search(orgId, member, "rhea harbourline")).hits, []);
      itemOf(yield* files.rename(orgId, coOwner, invoice.id, "Harbourline receipt.txt"));
      assert.lengthOf((yield* files.search(orgId, owner, "rhea receipt")).hits, 1);
      // A mention or a link of a Money file and of no file at all look the same to a teammate.
      assert.deepStrictEqual(yield* files.chips(orgId, member, [invoice.id, missing]), [
        { _tag: "locked", id: invoice.id },
        { _tag: "locked", id: missing },
      ]);
      assert.deepStrictEqual((yield* files.list(orgId, member, { view: "recent" })).items, []);
      const activity = yield* files.activity(orgId, member, {});
      assert.isFalse(activity.changes.some((change) => change.item.id === invoice.id));
      // Its bytes don't come for them through the bytes route either.
      assert.isUndefined(yield* files.bytesFor(orgId, member, invoice.id));
      assert.isDefined(yield* files.bytesFor(orgId, coOwner, invoice.id));
      void sql;
    }));

  test("Trash keeps a file 30 days; only time or an owner's own tap deletes it", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql, textOf } = yield* setup;
      const company = yield* roleOf("company");
      const plan = yield* upload(owner, company, "Plan.txt", "v1");
      itemOf(yield* files.trash(orgId, agent, [plan.id]));
      const trash = yield* files.list(orgId, owner, { view: "trash" });
      assert.deepStrictEqual(
        trash.items.map((item) => [item.name, item.trashed?.daysLeft, item.trashed?.by]),
        [["Plan.txt", 30, { _tag: "agent", agentId: finance }]],
      );
      // In Trash, never deleted: its bytes are still kept, and the blob store names them.
      assert.strictEqual(yield* textOf(plan.id), undefined, "Trash isn't served");
      const refs = sql`SELECT 1 FROM avalon_blob_refs WHERE org_id = ${orgId}`;
      assert.lengthOf(yield* refs, 1);
      // Nobody but an owner's own tap empties it: no agent, key, API key, scheduled path or teammate.
      for (const actor of [agent, key, system, ownerByApiKey, member, teamAgent])
        assert.strictEqual(
          (yield* failure(files.emptyTrash(orgId, actor, 1, trash.trashRevision))).message,
          "Only an owner can do that, from their own Avalon Flow app.",
        );
      // The confirm names the count; a different count changes nothing.
      assert.strictEqual(
        (yield* failure(files.emptyTrash(orgId, coOwner, 2, trash.trashRevision))).reason,
        "invalid_state",
      );
      yield* TestClock.adjust(29 * DAY);
      assert.strictEqual(yield* files.purgeExpired(orgId), 0);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_files WHERE file_id = ${plan.id}`, 1);
      yield* TestClock.adjust(DAY);
      assert.strictEqual(yield* files.purgeExpired(orgId), 1);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_files WHERE file_id = ${plan.id}`, 0);
      // The restore copy outlives its file by the Undo window, then goes with time alone.
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_file_copies`, 1);
      yield* TestClock.adjust(31 * DAY);
      yield* files.purgeExpired(orgId);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_file_copies`, 0);
      // The sweep's collection then lets the blob go: no row names it any more.
      assert.lengthOf(yield* refs, 1);
      yield* files.sweep(orgId);
      assert.lengthOf(yield* refs, 0);
      // A co-owner's own tap, for the count the confirm named, and it is recorded as theirs.
      const notes = yield* upload(owner, company, "Notes.txt", "n");
      itemOf(yield* files.trash(orgId, member, [notes.id]));
      assert.deepStrictEqual(
        yield* files.emptyTrash(
          orgId,
          coOwner,
          1,
          (yield* files.list(orgId, coOwner, { view: "trash" })).trashRevision,
        ),
        { removed: 1 },
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_file_changes WHERE op = 'purge' AND actor_kind = 'person'
          AND actor_id = ${ravi}`,
        1,
      );
    }));

  test("a restore copy kept before the blob store is checked on disk: missing, it is named and healed by the same bytes", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textOf, sql, stateDir } = yield* setup;
      const company = yield* roleOf("company");
      const old = yield* upload(owner, company, "Old.txt", "kept before");
      // As a host upgraded from the attachment store left it: the copy names a legacy file.
      const legacyId = createAttachmentId("avalon-files", "txt")!;
      const attachmentsDir = NodePath.join(stateDir, "attachments");
      const legacyPath = NodePath.join(attachmentsDir, `${legacyId}.txt`);
      yield* sql`UPDATE avalon_file_copies SET attachment_id = ${legacyId} WHERE org_id = ${orgId}`;
      const copyId = sql<{ id: string }>`SELECT attachment_id AS id FROM avalon_file_copies
        WHERE org_id = ${orgId}`.pipe(Effect.map((rows) => rows.map((row) => row.id)));
      // Restored without part of the attachment store: the check names it, not clean.
      assert.deepStrictEqual(
        (yield* files.check(orgId, owner)).problems.map((problem) => [problem.id, problem.problem]),
        [[old.id, "missing"]],
      );
      // On disk, the legacy copy still restores those bytes: the same bytes again keep no other.
      NodeFS.writeFileSync(legacyPath, "kept before");
      assert.strictEqual(
        resolveAttachmentPathById({ attachmentsDir, attachmentId: legacyId }),
        legacyPath,
      );
      assert.isEmpty((yield* files.check(orgId, owner)).problems);
      yield* upload(owner, company, "Again.txt", "kept before");
      assert.deepStrictEqual(yield* copyId, [legacyId]);
      // Gone again, the same bytes uploaded heal it: the copy now names a blob, and it opens.
      NodeFS.rmSync(legacyPath);
      yield* upload(owner, company, "Third.txt", "kept before");
      const [healed] = yield* copyId;
      assert.isTrue(isBlobCopy(healed!));
      assert.strictEqual(yield* textOf(old.id), "kept before");
      assert.isEmpty((yield* files.check(orgId, owner)).problems);
    }));

  test("widening is a person's own tap: an agent, a key, an API key and Avalon itself are told to ask the owner", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, widen } = yield* setup;
      const quotes = yield* roleOf("money.quotes");
      const company = yield* roleOf("company");
      const quote = yield* upload(owner, quotes, "Q-3.txt", "quote");
      const board = itemOf(yield* files.makeFolder(orgId, owner, company, "Board"));
      itemOf(yield* files.setAudience(orgId, owner, board.id, "owners"));
      for (const actor of [agent, key, ownerByApiKey, system]) {
        // Marking a folder the team's opens it.
        assert.strictEqual(
          (yield* failure(files.setAudience(orgId, actor, board.id, "team"))).message,
          ASK_OWNER,
        );
        assert.strictEqual(
          (yield* failure(files.move(orgId, actor, [quote.id], company))).message,
          ASK_OWNER,
        );
        assert.strictEqual(
          (yield* failure(files.move(orgId, actor, [quote.id], company, "widen"))).message,
          ASK_OWNER,
        );
        assert.strictEqual(
          (yield* failure(files.copy(orgId, actor, [quote.id], company))).message,
          ASK_OWNER,
        );
      }
      // The person is asked first, with who would gain sight; nothing moves until they choose.
      const asked = yield* files.move(orgId, owner, [quote.id], company);
      assert.deepStrictEqual(shown(asked), {
        _tag: "wider",
        gains: [{ personId: meera, name: "Meera" }],
      });
      assert.strictEqual((yield* files.get(orgId, owner, { id: quote.id })).item.parentId, quotes);
      // An agent may move it while keeping it to the owners: that widens nothing.
      const kept = itemOf(yield* files.move(orgId, agent, [quote.id], company, "keepNarrow"));
      assert.deepStrictEqual(
        [kept.parentId, kept.audience, kept.narrower],
        [company, "owners", true],
      );
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: quote.id }))).reason,
        "not_found",
      );
      // Clearing that label is widening again; narrowing is free.
      assert.strictEqual(
        (yield* failure(files.label(orgId, agent, quote.id, null))).message,
        ASK_OWNER,
      );
      itemOf(yield* confirm((plan) => files.label(orgId, owner, quote.id, null, plan)));
      assert.strictEqual((yield* files.get(orgId, member, { id: quote.id })).item.audience, "team");
      itemOf(yield* files.label(orgId, agent, quote.id, "owners"));
      // The owner's own tap, as the person they are: the move goes through when they choose to widen.
      itemOf(yield* confirm((plan) => files.label(orgId, owner, quote.id, null, plan)));
      const back = itemOf(yield* files.move(orgId, owner, [quote.id], quotes));
      assert.strictEqual(back.audience, "owners");
      const widened = itemOf(yield* widen(coOwner, [quote.id], company));
      assert.strictEqual(widened.audience, "team");
    }));

  test("Undo of a move kept owners only does not ask to widen", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const privateFolder = itemOf(yield* files.makeFolder(orgId, owner, company, "Private"));
      itemOf(yield* files.setAudience(orgId, owner, privateFolder.id, "owners"));
      const file = yield* upload(owner, privateFolder.id, "Notes.txt", "notes");
      const asked = yield* files.move(orgId, owner, [file.id], company);
      assert.strictEqual(asked._tag, "wider");
      const moved = yield* files.move(orgId, owner, [file.id], company, "keepNarrow");
      const kept = itemOf(moved);
      assert.deepStrictEqual(
        [kept.parentId, kept.audience, kept.narrower],
        [company, "owners", true],
      );

      const undone = yield* files.undo(orgId, owner, batchOf(moved));
      const back = itemOf(undone);
      assert.deepStrictEqual([back.parentId, back.audience], [privateFolder.id, "owners"]);
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );

      const redone = itemOf(yield* files.undo(orgId, owner, batchOf(undone)));
      assert.deepStrictEqual(
        [redone.parentId, redone.audience, redone.narrower],
        [company, "owners", true],
      );
    }));

  test("Undo of a move that widened puts the file back to owners only without asking", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const privateFolder = itemOf(yield* files.makeFolder(orgId, owner, company, "Private"));
      itemOf(yield* files.setAudience(orgId, owner, privateFolder.id, "owners"));
      const file = yield* upload(coOwner, privateFolder.id, "Notes.txt", "notes");
      const moved = yield* confirm((plan) =>
        files.move(orgId, owner, [file.id], company, "widen", plan),
      );
      assert.strictEqual((yield* files.get(orgId, member, { id: file.id })).item.parentId, company);

      // A newly admitted reader sees the file, not who supplied its earlier private version.
      assert.lengthOf((yield* files.search(orgId, owner, "ravi notes")).hits, 1);
      assert.isEmpty((yield* files.search(orgId, member, "ravi notes")).hits);

      const back = itemOf(yield* files.undo(orgId, owner, batchOf(moved)));
      assert.deepStrictEqual([back.parentId, back.audience], [privateFolder.id, "owners"]);
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
    }));

  test("Undo asks when returning a kept-narrow file to a now-team folder would widen", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const original = itemOf(yield* files.makeFolder(orgId, owner, company, "Original"));
      itemOf(yield* files.setAudience(orgId, owner, original.id, "owners"));
      const file = yield* upload(owner, original.id, "Notes.txt", "notes");
      const moved = batchOf(yield* files.move(orgId, owner, [file.id], company, "keepNarrow"));
      itemOf(yield* confirm((plan) => files.setAudience(orgId, owner, original.id, "team", plan)));

      assert.strictEqual((yield* failure(files.undo(orgId, agent, moved))).message, ASK_OWNER);
      const asked = yield* files.undo(orgId, owner, moved);
      assert.deepStrictEqual(shown(asked), {
        _tag: "wider",
        gains: [{ personId: meera, name: "Meera" }],
      });
      const stillKept = (yield* files.get(orgId, owner, { id: file.id })).item;
      assert.deepStrictEqual([stillKept.parentId, stillKept.audience], [company, "owners"]);

      const back = itemOf(yield* files.undo(orgId, owner, moved, planOf(asked)));
      assert.deepStrictEqual([back.parentId, back.audience], [original.id, "team"]);
      assert.strictEqual(
        (yield* files.get(orgId, member, { id: file.id })).item.parentId,
        original.id,
      );
    }));

  test("a turn that read outside text may read files and change none", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      const company = yield* roleOf("company");
      const unfiled = yield* roleOf("unfiled");
      const plan = yield* upload(owner, company, "Plan.txt", "v1");
      const gone = yield* upload(owner, company, "Old.txt", "old");
      itemOf(yield* files.trash(orgId, owner, [gone.id]));
      const moved = batchOf(yield* files.move(orgId, owner, [plan.id], unfiled));
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'turn-1', 1, 'mail:inbox')`;
      assert.strictEqual((yield* files.get(orgId, agent, { id: plan.id })).item.name, "Plan.txt");
      assert.lengthOf((yield* files.list(orgId, agent, { folderId: unfiled })).items, 1);
      const refusals = [
        yield* failure(files.move(orgId, agent, [plan.id], company)),
        yield* failure(files.copy(orgId, agent, [plan.id], company)),
        yield* failure(files.rename(orgId, agent, plan.id, "New.txt")),
        yield* failure(files.trash(orgId, agent, [plan.id])),
        yield* failure(files.restore(orgId, agent, [gone.id])),
        yield* failure(files.makeFolder(orgId, agent, company, "Inbox")),
        yield* failure(files.undo(orgId, agent, moved)),
        yield* failure(files.label(orgId, agent, plan.id, "owners")),
      ];
      assert.deepStrictEqual(
        refusals.map((error) => error.message),
        refusals.map(() => OUTSIDE_REFUSAL),
      );
      // Another turn of the same agent is not held back.
      const later: FilesActor = { ...agent, wakeupId: "turn-9" } as FilesActor;
      itemOf(yield* files.rename(orgId, later, plan.id, "New.txt"));
    }));

  test("a mention is the id alone, drawn per reader; the sender learns first who can't open it", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      const company = yield* roleOf("company");
      const quotes = yield* roleOf("money.quotes");
      const open = yield* upload(owner, company, "Brief.txt", "brief");
      const secret = yield* upload(owner, quotes, "Termination - Ravi.txt", "x");
      const binned = yield* upload(owner, company, "Draft.txt", "d");
      itemOf(yield* files.trash(orgId, owner, [binned.id]));
      assert.deepStrictEqual(yield* files.chips(orgId, member, [open.id, secret.id, binned.id]), [
        { _tag: "open", id: open.id, name: "Brief.txt", path: "Company", kind: "file" },
        { _tag: "locked", id: secret.id },
        { _tag: "trashed", id: binned.id, name: "Draft.txt", daysLeft: 30, restorable: true },
      ]);
      // A move shows live: the chip follows the file, never its old path.
      itemOf(yield* files.move(orgId, owner, [open.id], yield* roleOf("unfiled")));
      assert.deepStrictEqual((yield* files.chips(orgId, member, [open.id]))[0], {
        _tag: "open",
        id: open.id,
        name: "Brief.txt",
        path: "Unfiled",
        kind: "file",
      });
      // Deleted for good reads as gone to an owner; to a teammate, as any file they can't open.
      itemOf(yield* files.trash(orgId, owner, [secret.id]));
      yield* files.emptyTrash(
        orgId,
        owner,
        2,
        (yield* files.list(orgId, owner, { view: "trash" })).trashRevision,
      );
      assert.deepStrictEqual(yield* files.chips(orgId, owner, [secret.id]), [
        { _tag: "gone", id: secret.id },
      ]);
      assert.deepStrictEqual(yield* files.chips(orgId, member, [secret.id]), [
        { _tag: "locked", id: secret.id },
      ]);
      // Before sending: who in the chat can't open it.
      const chatId = AvalonChatId.make("team");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '2026-11-01T00:00:00Z')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
          role, joined_at)
        VALUES ('m1', ${orgId}, ${chatId}, 'person', ${rhea}, 'owner', '2026-11-01T00:00:00Z'),
          ('m2', ${orgId}, ${chatId}, 'person', ${meera}, 'member', '2026-11-01T00:00:00Z'),
          ('m3', ${orgId}, ${chatId}, 'person', ${kai}, 'member', '2026-11-01T00:00:00Z')`;
      const pay = yield* upload(owner, quotes, "Pay.txt", "p");
      // Kai has left the company: no longer in the chat's reach at all (main's `personCanReadChat`).
      assert.deepStrictEqual(yield* files.reach(orgId, owner, chatId, [open.id, pay.id]), {
        files: [
          { id: open.id, cannotOpen: [] },
          { id: pay.id, cannotOpen: [{ personId: meera, name: "Meera" }] },
        ],
      });
      // A teammate can't ask about a file they can't open: it reads as missing.
      assert.strictEqual(
        (yield* failure(files.reach(orgId, member, chatId, [pay.id]))).reason,
        "not_found",
      );
      // Archived chats and removed people are also rejected.
      const archivedChatId = AvalonChatId.make("archived-reach");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at, archived_at)
        VALUES (${orgId}, ${archivedChatId}, 'team_group', 0, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
          role, joined_at)
        VALUES ('ar1', ${orgId}, ${archivedChatId}, 'person', ${meera}, 'member', '2026-11-01T00:00:00Z')`;
      assert.strictEqual(
        (yield* failure(files.reach(orgId, member, archivedChatId, [open.id]))).reason,
        "not_found",
      );
      yield* sql`UPDATE avalon_people SET removed_at = '2026-11-02T00:00:00Z'
        WHERE org_id = ${orgId} AND person_id = ${meera}`;
      assert.strictEqual(
        (yield* failure(files.reach(orgId, member, chatId, [open.id]))).reason,
        "not_found",
      );
    }));

  test("who can see a folder is what each person's own list says, told only to someone who sees it", () =>
    Effect.gen(function* () {
      const { files, roleOf, sql } = yield* setup;
      const named = (id: string, actor = owner) =>
        files.readers(orgId, actor, id).pipe(
          Effect.map(({ everyone, people }) => ({
            everyone,
            names: people.map((person) => person.name),
          })),
        );
      const company = yield* roleOf("company");
      const money = yield* roleOf("money");
      // Kai has left the company: neither a reader nor a reason to say "not everyone".
      assert.deepStrictEqual(yield* named(company, member), {
        everyone: true,
        names: ["Meera", "Ravi", "Rhea"],
      });
      const pay = itemOf(yield* files.makeFolder(orgId, owner, company, "Pay")).id;
      yield* files.setAudience(orgId, owner, pay, "owners");
      const inside = itemOf(yield* files.makeFolder(orgId, owner, pay, "2026")).id;
      yield* openStudio(orgId, "team");
      yield* addRecord(orgId, "clients", { name: "Harbourline", kept: "yes" });
      const client = yield* files.folderFor(orgId, "client:clients:1");
      for (const id of [pay, inside, money, client]) {
        assert.deepStrictEqual(yield* named(id), { everyone: false, names: ["Ravi", "Rhea"] });
        // Someone it is closed to can't learn who it is open to, or that it is there.
        assert.strictEqual((yield* failure(files.readers(orgId, member, id))).reason, "not_found");
        assert.strictEqual(
          (yield* failure(files.list(orgId, member, { folderId: id }))).reason,
          "not_found",
        );
      }
      // Each rule's own opening moves the line: Money handed over, and the client opened to the team.
      yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE org_id = ${orgId} AND person_id = ${meera}`;
      yield* keepRecord(orgId, "clients:1", false);
      for (const id of [money, client]) {
        assert.isTrue((yield* named(id, member)).everyone);
        yield* files.list(orgId, member, { folderId: id });
      }
      assert.isFalse((yield* named(pay)).everyone);
      // Someone who has left, a file and a folder in Trash are all "not found".
      const brief = itemOf(yield* files.makeFolder(orgId, owner, company, "Old")).id;
      yield* files.trash(orgId, owner, [brief]);
      for (const [actor, id] of [
        [noPlace, company],
        [owner, brief],
      ] as const)
        assert.strictEqual((yield* failure(files.readers(orgId, actor, id))).reason, "not_found");
    }));

  test("every change says who made it, and Undo puts back exactly what was there", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textAt } = yield* setup;
      const company = yield* roleOf("company");
      const unfiled = yield* roleOf("unfiled");
      const plan = yield* upload(member, company, "Plan.txt", "v1");
      const moved = batchOf(yield* files.move(orgId, agent, [plan.id], unfiled));
      const renamed = batchOf(yield* files.rename(orgId, owner, plan.id, "Launch plan.txt"));
      assert.strictEqual(yield* textAt("Unfiled/Launch plan.txt"), "v1");
      const lines = (yield* files.activity(orgId, owner, {})).changes.filter(
        (change) => change.item.id === plan.id,
      );
      assert.deepStrictEqual(
        lines.map((change) => [change.op, change.by, change.from?.name, change.to?.name]),
        [
          ["rename", { _tag: "person", personId: rhea }, undefined, "Unfiled"],
          ["move", { _tag: "agent", agentId: finance, for: rhea }, "Company", "Unfiled"],
          ["make", { _tag: "person", personId: meera }, undefined, "Company"],
        ],
      );
      assert.deepStrictEqual(
        (yield* files.activity(orgId, owner, { who: "agents" })).changes.map((change) => change.op),
        ["move"],
      );
      // The rename since stops the move's undo: it can't be put back as it was.
      assert.strictEqual((yield* failure(files.undo(orgId, owner, moved))).reason, "invalid_state");
      const unrenamed = itemOf(yield* files.undo(orgId, member, renamed));
      assert.deepStrictEqual(
        [unrenamed.parentId, unrenamed.name, unrenamed.audience],
        [unfiled, "Plan.txt", "team"],
      );
      // Anything done since, even undone again, keeps the move from being undone as it was.
      assert.strictEqual((yield* failure(files.undo(orgId, owner, moved))).reason, "invalid_state");
      // A fresh move undone puts back exactly; undone once only; undoing the undo is Redo.
      const again = batchOf(yield* files.move(orgId, agent, [plan.id], company));
      const unmove = yield* files.undo(orgId, owner, again);
      const back = itemOf(unmove);
      assert.deepStrictEqual([back.parentId, back.name], [unfiled, "Plan.txt"]);
      assert.strictEqual(yield* textAt("Unfiled/Plan.txt"), "v1");
      assert.isUndefined(yield* textAt("Company/Plan.txt"));
      assert.strictEqual((yield* failure(files.undo(orgId, owner, again))).reason, "invalid_state");
      const redone = itemOf(yield* files.undo(orgId, owner, batchOf(unmove)));
      assert.deepStrictEqual([redone.parentId, redone.name], [company, "Plan.txt"]);
      assert.strictEqual(yield* textAt("Company/Plan.txt"), "v1");
      // Trash undone comes back where it was; a made folder undone goes to Trash, never away.
      const binned = batchOf(yield* files.trash(orgId, teamAgent, [plan.id]));
      const restored = itemOf(yield* files.undo(orgId, member, binned));
      assert.deepStrictEqual(
        [restored.parentId, restored.trashed, restored.audience],
        [company, undefined, "team"],
      );
      const made = batchOf(yield* files.makeFolder(orgId, owner, company, "Q4"));
      assert.strictEqual(itemOf(yield* files.undo(orgId, owner, made)).trashed?.daysLeft, 30);
    }));

  test("restore goes back where it was, or to the nearest folder still there, and says which", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textAt } = yield* setup;
      const company = yield* roleOf("company");
      const q4 = itemOf(yield* files.makeFolder(orgId, owner, company, "Q4"));
      const memo = yield* upload(owner, q4.id, "Memo.txt", "m");
      itemOf(yield* files.trash(orgId, owner, [memo.id]));
      itemOf(yield* files.trash(orgId, owner, [q4.id]));
      const result = yield* files.restore(orgId, owner, [memo.id]);
      assert.deepStrictEqual(result._tag === "changed" ? result.placed : undefined, [
        { id: memo.id, folder: { id: company, name: "Company" }, elsewhere: true },
      ]);
      const twin = yield* upload(owner, company, "Notes.txt", "one");
      itemOf(yield* files.trash(orgId, owner, [twin.id]));
      yield* upload(owner, company, "Notes.txt", "two");
      assert.strictEqual(
        (yield* failure(files.restore(orgId, owner, [twin.id]))).reason,
        "invalid_state",
      );
      assert.strictEqual(yield* textAt("Company/Notes.txt"), "two");
      assert.isDefined((yield* files.get(orgId, owner, { id: twin.id })).item.trashed);
    }));

  test("no call reaches outside the files root: no .., no absolute path, no name that folds into another", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      yield* upload(owner, company, "Brief.txt", "b");
      for (const path of [
        "../attachments",
        "Company/../Money",
        "/etc/passwd",
        "C:/Windows",
        "\\\\host\\share",
        "Company/./Brief.txt",
        "Company//Brief.txt",
      ])
        assert.strictEqual(
          (yield* failure(files.get(orgId, owner, { path }))).reason,
          "not_found",
          path,
        );
      assert.strictEqual(
        (yield* files.get(orgId, owner, { path: "Company/Brief.txt" })).item.name,
        "Brief.txt",
      );
      for (const name of [
        "..",
        ".",
        "a/b",
        "a\\b",
        "tab\there",
        ".avalon-temp",
        " lead",
        "x".repeat(256),
      ])
        assert.strictEqual(
          (yield* failure(files.makeFolder(orgId, owner, company, name))).reason,
          "invalid_state",
          name,
        );
      itemOf(yield* files.makeFolder(orgId, owner, company, "Café"));
      for (const name of ["café", "CAFÉ", "Cafe\u0301"])
        assert.strictEqual(
          (yield* failure(files.makeFolder(orgId, owner, company, name))).reason,
          "invalid_state",
        );
      const other = yield* upload(owner, company, "a.txt", "a");
      assert.strictEqual(
        (yield* failure(files.rename(orgId, owner, other.id, "BRIEF.txt"))).reason,
        "invalid_state",
      );
    }));

  test("the check names files whose bytes are gone, and only the owner level reads it", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const gone = yield* upload(owner, company, "Gone.txt", "g");
      yield* upload(owner, company, "Kept.txt", "k");
      const stored = yield* files.bytesFor(orgId, owner, gone.id);
      assert(stored !== undefined && "path" in stored);
      NodeFS.rmSync(stored.path);
      const check = yield* files.check(orgId, owner);
      assert.deepStrictEqual(
        check.problems.map((problem) => [problem.path, problem.problem]),
        [["Company › Gone.txt", "missing"]],
      );
      assert.strictEqual((yield* failure(files.check(orgId, member))).reason, "not_allowed");
      // A mention never waits on the bytes: chips still answer.
      assert.strictEqual((yield* files.chips(orgId, member, [gone.id]))[0]!._tag, "open");
    }));

  test("copies a file or a folder as new files, and Undo of a copy puts it in Trash", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textAt } = yield* setup;
      const company = yield* roleOf("company");
      const unfiled = yield* roleOf("unfiled");
      const q4 = itemOf(yield* files.makeFolder(orgId, owner, company, "Q4"));
      yield* upload(owner, q4.id, "Memo.txt", "memo");
      const copied = yield* files.copy(orgId, member, [q4.id], unfiled);
      if (copied._tag !== "changed") throw new Error("copy");
      assert.strictEqual(yield* textAt("Unfiled/Q4/Memo.txt"), "memo");
      const inside = yield* files.list(orgId, member, { folderId: copied.items[0]!.id });
      assert.deepStrictEqual(
        inside.items.map((item) => item.name),
        ["Memo.txt"],
      );
      itemOf(yield* files.undo(orgId, member, copied.batchId));
      assert.isUndefined(yield* textAt("Unfiled/Q4/Memo.txt"));
      assert.strictEqual(yield* textAt("Company/Q4/Memo.txt"), "memo");
    }));

  test("files each doc in its home, follows its versions, title and Trash, and never refiles a deleted one", () =>
    Effect.gen(function* () {
      const { files, sql, textAt, stateDir } = yield* setup;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, created_at)
        VALUES (${orgId}, 'docs', 'Docs', 'D', 1)`;
      yield* openStudio(orgId, "team");
      const record = (
        id: string,
        key: string,
        title: string,
        extra: Record<string, unknown> = {},
      ) =>
        (extra["register"] ?? "docs") === "docs"
          ? sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
              created_by_kind, origin_key, created_at, updated_at, state, team_shared, party_id,
              fields_json)
            VALUES (${orgId}, ${id}, ${key}, ${title}, 'person', ${rhea},
              'person', ${extra["origin"] ?? `seed:${id}`}, 1, 1, ${extra["state"] ?? "open"},
              ${extra["shared"] ?? 0}, ${extra["party"] ?? null}, ${extra["fields"] ?? "{}"})`
          : addRecord(orgId, "clients", { name: title });
      const version = (id: string, n: number, body: string, file: unknown = null) =>
        sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
            summary, operations_json, actor_kind, actor_id, via, wakeup_id, origin_key, created_at,
            file_json)
          VALUES (${orgId}, ${id}, ${n}, ${file === null ? "markdown" : "file"}, ${body}, 'x',
            ${n === 1 ? "created" : "edited"}, 'Wrote it', '[]', 'agent', 'finance', 'lead', 'w-1',
            ${`seed:${id}:${n}`}, ${Date.UTC(2026, 10, 20)}, ${file === null ? null : JSON.stringify(file)})`;
      yield* record("clients:1", "C-1", "Harbourline", { register: "clients" });
      yield* record("d1", "D-1", "Launch plan", { fields: '{"home":"company"}', shared: 1 });
      yield* version("d1", 1, "# Launch");
      yield* record("d2", "D-2", "Pricing", { party: "clients:1" });
      yield* version("d2", 1, "# Prices");
      yield* record("d3", "D-3", "Old notes", { state: "dropped" });
      yield* version("d3", 1, "# Old");
      yield* record("d4", "D-4", "Finance", { origin: `${STORED_ID.character}finance` });
      yield* version("d4", 1, "# Who Finance is");
      // A mail attachment saved as a doc: Files reads it from the store Docs keeps it in.
      const attachments = NodePath.join(stateDir, "attachments");
      NodeFS.mkdirSync(attachments, { recursive: true });
      const pdf = `${STORED_ID.attachmentDash}11111111-1111-4111-8111-111111111111-pdf`;
      NodeFS.writeFileSync(NodePath.join(attachments, `${pdf}.pdf`), "%PDF-1.4 invented");
      yield* record("d5", "D-5", "Statement", {});
      yield* version("d5", 1, "", {
        source: { kind: "mail", from: "bank@example.com", date: null, untrusted: true },
        attachmentId: pdf,
        name: "Statement Nov.pdf",
        mimeType: "application/pdf",
        bytes: 17,
        sha256: "a".repeat(64),
        pages: null,
        recipe: null,
        inputsHash: "b".repeat(64),
        workerId: "w",
        number: null,
        draft: false,
      });
      // A bill Avalon read becomes a file under Money, by the month it came in.
      const photo = `${STORED_ID.attachmentDash}22222222-2222-4222-8222-222222222222-jpg`;
      NodeFS.writeFileSync(NodePath.join(attachments, `${photo}.jpg`), "invented jpeg");
      yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
          file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
          added_by_person_id, added_at, state)
        VALUES (${orgId}, ${"c".repeat(64)}, ${photo}, 'chat', 'm', 'Harbor Cafe.jpg', 'image',
          'image/jpeg', 13, 'b', 0, 'finance', 'chat', 'w', ${meera}, ${Date.UTC(2026, 9, 3)}, 'read')`;
      assert.strictEqual(yield* files.syncDocs(orgId), 0);
      assert.strictEqual(yield* textAt("Company/Launch plan.md"), "# Launch");
      assert.strictEqual(yield* textAt("Clients/Harbourline/Pricing.md"), "# Prices");
      assert.strictEqual(yield* textAt("From mail/Statement Nov.pdf"), "%PDF-1.4 invented");
      assert.strictEqual(
        yield* textAt("Money/Bills and receipts/2026-10/Harbor Cafe.jpg"),
        "invented jpeg",
      );
      assert.isUndefined(yield* textAt("Unfiled/Finance.md"), "characters stay out");
      const shared = yield* files.get(orgId, member, { path: "Company/Launch plan.md" });
      assert.deepStrictEqual(shared.item.doc, {
        key: "D-1",
        can: { rename: false, move: false, trash: false },
      });
      assert.deepStrictEqual(shared.item.changedBy, { _tag: "agent", agentId: finance });
      // A client's doc opens to the team whether or not Docs shared it; the company's mail doesn't.
      const pricing = yield* files.get(orgId, member, { path: "Clients/Harbourline/Pricing.md" });
      assert.deepStrictEqual(pricing.item.doc, {
        key: "D-2",
        can: { rename: false, move: false, trash: false },
      });
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { path: "From mail/Statement Nov.pdf" }))).reason,
        "not_found",
      );
      const mail = yield* files.get(orgId, owner, { path: "From mail/Statement Nov.pdf" });
      assert.isTrue(mail.item.untrusted);
      const deleted = (yield* files.list(orgId, owner, { view: "trash" })).items;
      assert.deepStrictEqual(
        deleted.map((item) => [item.name, item.trashed?.daysLeft]),
        [["Old notes.md", 30]],
      );
      // Run again: nothing more is filed or changed.
      const before = yield* sql`SELECT COUNT(*) AS n FROM avalon_file_changes`;
      yield* files.syncDocs(orgId);
      assert.deepStrictEqual(yield* sql`SELECT COUNT(*) AS n FROM avalon_file_changes`, before);
      // A new version and a new title: the file is rewritten and renamed, by who wrote it.
      yield* sql`UPDATE avalon_docs SET title = 'Go-live plan' WHERE record_id = 'd1'`;
      yield* version("d1", 2, "# Go live");
      yield* files.syncDoc(orgId, "d1");
      assert.isUndefined(yield* textAt("Company/Launch plan.md"));
      assert.strictEqual(yield* textAt("Company/Go-live plan.md"), "# Go live");
      const lines = (yield* files.activity(orgId, owner, {})).changes.slice(0, 2);
      assert.deepStrictEqual(
        lines.map((line) => [line.op, line.by]),
        [
          ["rename", { _tag: "agent", agentId: finance }],
          ["write", { _tag: "agent", agentId: finance }],
        ],
      );
      // An Avalon document is renamed and deleted through its doc (`docItems.ts`), never by its file alone.
      const id = shared.item.id;
      for (const refused of [
        yield* failure(files.rename(orgId, owner, id, "Other.md")),
        yield* failure(files.trash(orgId, owner, [id])),
      ])
        assert.match(refused.message, /on its own/);
      // A folder holding one goes to Trash without it: the doc's file stays out, a level up.
      const archive = itemOf(
        yield* files.makeFolder(orgId, owner, shared.item.parentId!, "Archive"),
      );
      itemOf(yield* files.move(orgId, owner, [id], archive.id));
      itemOf(yield* files.trash(orgId, owner, [archive.id]));
      const kept = yield* files.get(orgId, owner, { id });
      assert.deepStrictEqual(
        [kept.item.parentId, kept.item.trashed],
        [shared.item.parentId, undefined],
      );
      // Deleted in Docs: into Trash, then gone after 30 days, and not filed again while deleted.
      yield* sql`UPDATE avalon_docs SET state = 'dropped' WHERE record_id = 'd1'`;
      yield* files.syncDocs(orgId);
      assert.isUndefined(yield* textAt("Company/Go-live plan.md"));
      yield* TestClock.adjust(31 * DAY);
      assert.strictEqual(
        yield* files.purgeExpired(orgId),
        3,
        "the old doc, this one and the Archive folder",
      );
      yield* files.syncDocs(orgId);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_files WHERE record_id = 'd1'`, 0);
      // Brought back in Docs: filed again, as it is now.
      yield* sql`UPDATE avalon_docs SET state = 'open' WHERE record_id = 'd1'`;
      yield* files.syncDocs(orgId);
      assert.strictEqual(yield* textAt("Company/Go-live plan.md"), "# Go live");
    }));

  test("sweep does not stall concurrent uploads behind a 64-permit refGuard lock", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textOf } = yield* setup;
      const blobs = files.own.blobs;
      const company = yield* roleOf("company");

      // Plant an aged unreferenced blob so sweep actually executes the unlink-batch path.
      const orphan = yield* blobs.put(new TextEncoder().encode("aged-orphan-blob"));
      const orphanPath = yield* blobs.pathFor(orphan.sha256);
      NodeFS.utimesSync(orphanPath, 0, 0);

      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();

      // Hold a long-running guarded upload open so any stop-the-world 64-permit sweep would stall.
      const slowGuard = yield* withBlobRefGuard(
        Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
        }),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(entered);

      // Run sweep and a concurrent upload while the first guarded upload is still in flight.
      const sweepFiber = yield* files.sweep(orgId).pipe(Effect.forkChild);
      const concurrent = yield* upload(owner, company, "Concurrent.txt", "never stalled");
      yield* Fiber.join(sweepFiber);

      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(slowGuard);

      assert.strictEqual(yield* textOf(concurrent.id), "never stalled");
      // Once the slow upload finishes, the next quiet sweep reclaims the aged orphan blob.
      yield* files.sweep(orgId);
      assert.isFalse(yield* blobs.has(orphan.sha256));
    }));
});
