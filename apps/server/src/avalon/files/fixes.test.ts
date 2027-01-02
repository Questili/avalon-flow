// oxlint-disable effecttsgo/node-builtin-import -- the probes look at the real tree Avalon writes, in a fresh temp folder.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { addRecord, openStudio } from "../access/studio.testkit.ts";
import { ASK_OWNER, OWNERS_ALWAYS } from "./AvalonFiles.ts";
import {
  agent,
  batchOf,
  DAY,
  failure,
  filesTest,
  itemOf,
  meera,
  member,
  orgId,
  owner,
  rhea,
  setup,
  shown,
} from "./files.testkit.ts";

// The first review's probes, each one a test: invented company, people and files only.
const test = filesTest();

/** A client the teammate can't see, with its folder under Clients and a file in it. */
const hiddenClient = Effect.gen(function* () {
  const context = yield* setup;
  const { files } = context;
  yield* openStudio(orgId, "team");
  yield* addRecord(orgId, "clients", { name: "Harbourline", kept: "yes" });
  const folder = yield* files.folderFor(orgId, "client:clients:1");
  const brief = yield* context.upload(owner, folder, "Brief.txt", "brief");
  return { ...context, folder, brief };
});

/** A doc seeded straight into Docs' tables, and mirrored once. */
const seedDoc = Effect.fn("fixes.seedDoc")(function* (
  sql: Effect.Success<typeof setup>["sql"],
  id: string,
  extra: { readonly shared?: number; readonly home?: string } = {},
) {
  yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind,
      owner_id, created_by_kind, origin_key, created_at, updated_at, state, team_shared, fields_json)
    VALUES (${orgId}, ${id}, ${`D-${id.slice(1)}`}, ${`Doc ${id}`}, 'person', ${rhea},
      'person', ${`seed:${id}`}, 1, 1, 'open', ${extra.shared ?? 0},
      ${JSON.stringify({ home: extra.home ?? "company" })})`;
  yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
      summary, operations_json, actor_kind, actor_id, via, origin_key, created_at)
    VALUES (${orgId}, ${id}, 1, 'markdown', '# Body', 'x', 'created', 'New', '[]', 'person', ${rhea},
      'owner', ${`seed:${id}:1`}, 1)`;
});

describe("Files, the first review's fix round", () => {
  test("an upload over their own file asks, and never saves over someone else's", () =>
    Effect.gen(function* () {
      const { files, pending, textOf, upload, roleOf } = yield* setup;
      yield* openStudio(orgId, "team");
      const folder = yield* roleOf("company");
      const names = Effect.map(files.list(orgId, owner, { folderId: folder }), (one) =>
        one.items.map((item) => item.name).filter((name) => name.startsWith("Plan")),
      );
      const again = (actor: typeof owner, text: string, same: "ask" | "version" | "beside") =>
        files.upload(orgId, actor, folder, [pending("Plan.txt", text)], "session:test", same);
      const plan = yield* upload(owner, folder, "Plan.txt", "first");
      assert.deepStrictEqual(yield* again(owner, "second", "ask"), {
        _tag: "again",
        names: ["Plan.txt"],
      });
      assert.deepStrictEqual(yield* names, ["Plan.txt"]);
      const next = itemOf(yield* again(owner, "second", "version"));
      assert.strictEqual(next.id, plan.id);
      assert.strictEqual(yield* textOf(plan.id), "second");
      assert.deepStrictEqual(yield* names, ["Plan.txt"]);
      // To anyone else it isn't theirs to replace, whatever they ask for.
      for (const same of ["ask", "version"] as const) yield* again(member, "other", same);
      assert.strictEqual(yield* textOf(plan.id), "second");
      assert.deepStrictEqual(yield* names, ["Plan (2).txt", "Plan (3).txt", "Plan.txt"]);
    }));

  test("a change to one file is saved over that file or refused, never filed beside it", () =>
    Effect.gen(function* () {
      const { files, pending, textOf, upload, roleOf, sql } = yield* setup;
      const folder = yield* roleOf("company");
      const change = (actor: typeof owner, id: string, text: string, parent = folder) =>
        files.upload(
          orgId,
          actor,
          parent,
          [pending("Visit.txt", text)],
          "session:test",
          "version",
          id,
        );
      const mayChange = (actor: typeof owner, id: string) =>
        Effect.map(files.get(orgId, actor, { id }), ({ item }) => item.mayChange === true);
      const inFolder = Effect.map(files.list(orgId, owner, { folderId: folder }), (one) =>
        one.items.map((item) => item.name).filter((name) => name.startsWith("Visit")),
      );
      const visit = yield* upload(owner, folder, "Visit.txt", "first");
      assert.strictEqual(itemOf(yield* change(owner, visit.id, "second")).id, visit.id);
      assert.strictEqual(yield* textOf(visit.id), "second");
      const refused = Effect.fnUntraced(function* (actor: typeof owner, parent = folder) {
        const error = yield* failure(change(actor, visit.id, "lost", parent));
        assert.strictEqual(error.reason, "not_allowed");
        assert.strictEqual(yield* textOf(visit.id), "second");
        assert.deepStrictEqual(yield* inFolder, ["Visit.txt"]);
      });
      // Added to a record in a Space: the record holds these words, so Files never changes them.
      yield* sql`UPDATE avalon_files SET source_key = 'space:visit-1'
        WHERE org_id = ${orgId} AND file_id = ${visit.id}`;
      yield* refused(owner);
      assert.isFalse(yield* mayChange(owner, visit.id));
      yield* sql`UPDATE avalon_files SET source_key = NULL
        WHERE org_id = ${orgId} AND file_id = ${visit.id}`;
      yield* refused(member);
      yield* refused(owner, yield* roleOf("unfiled"));
      // The app offers a change by the same rule.
      const own = yield* upload(owner, folder, "Own.txt", "mine");
      assert.isTrue(yield* mayChange(owner, own.id));
      assert.isFalse(yield* mayChange(member, own.id));
    }));

  test("only an owner gets Trash on a filing folder or a folder containing it", () =>
    Effect.gen(function* () {
      const { files, roleOf } = yield* setup;
      const company = yield* roleOf("company");
      const unfiled = yield* roleOf("unfiled");
      const top = yield* files.list(orgId, member, {});
      assert.strictEqual(top.items.find((item) => item.id === company)?.canTrash, false);
      assert.isUndefined((yield* files.get(orgId, owner, { id: company })).item.canTrash);
      const box = itemOf(yield* files.makeFolder(orgId, owner, company, "Storage"));
      const read = files.get(orgId, member, { id: box.id });
      assert.isUndefined((yield* read).item.canTrash);
      itemOf(yield* files.move(orgId, owner, [unfiled], box.id));
      assert.strictEqual((yield* read).item.canTrash, false);
      assert.strictEqual(
        (yield* files.search(orgId, member, "Storage")).hits[0]?.item.canTrash,
        false,
      );
      assert.strictEqual(
        (yield* failure(files.trash(orgId, member, [box.id]))).reason,
        "not_allowed",
      );
      itemOf(yield* files.move(orgId, owner, [unfiled], company));
      assert.isUndefined((yield* read).item.canTrash);
      itemOf(yield* files.trash(orgId, member, [box.id]));
    }));

  test("1. a copy or move never opens a file to more people, by role or by label, without the person's own choice", () =>
    Effect.gen(function* () {
      const { files, folder, brief, roleOf } = yield* hiddenClient;
      const company = yield* roleOf("company");
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: brief.id }))).reason,
        "not_found",
      );
      // The folder's own audience is the team's, but the client behind it is not hers to see.
      for (const ids of [[folder], [brief.id]]) {
        assert.strictEqual(
          (yield* failure(files.copy(orgId, agent, ids, company))).message,
          ASK_OWNER,
        );
        assert.deepStrictEqual(shown(yield* files.copy(orgId, owner, ids, company)), {
          _tag: "wider",
          gains: [{ personId: meera, name: "Meera" }],
        });
      }
      // Moving the file out of the client's folder opens it; moving the folder, client and all, doesn't.
      assert.strictEqual(
        (yield* failure(files.move(orgId, agent, [brief.id], company))).message,
        ASK_OWNER,
      );
      assert.deepStrictEqual(shown(yield* files.move(orgId, owner, [brief.id], company)), {
        _tag: "wider",
        gains: [{ personId: meera, name: "Meera" }],
      });
      // Kept narrow, the copy stays out of her reach, files inside a copied folder included.
      const kept = itemOf(yield* files.copy(orgId, agent, [folder], company, "keepNarrow"));
      const inside = yield* files.list(orgId, owner, { folderId: kept.id });
      for (const item of [kept, ...inside.items])
        assert.strictEqual(
          (yield* failure(files.get(orgId, member, { id: item.id }))).reason,
          "not_found",
        );
    }));

  test("1. a restore lands no wider than it was: with its owners-only folder gone, it lands owners-only", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const q4 = itemOf(yield* files.makeFolder(orgId, owner, company, "Q4"));
      itemOf(yield* files.setAudience(orgId, owner, q4.id, "owners"));
      const pay = yield* upload(owner, q4.id, "Pay.txt", "pay");
      itemOf(yield* files.trash(orgId, owner, [pay.id]));
      itemOf(yield* files.trash(orgId, owner, [q4.id]));
      const back = itemOf(yield* files.restore(orgId, owner, [pay.id]));
      assert.deepStrictEqual([back.parentId, back.audience], [company, "owners"]);
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: pay.id }))).reason,
        "not_found",
      );
    }));

  test("2. Files reads a mirrored doc by its reach in Docs now, and keeps a narrower Files label", () =>
    Effect.gen(function* () {
      const { files, sql } = yield* setup;
      yield* seedDoc(sql, "d1", { shared: 1 });
      yield* files.syncDocs(orgId);
      const doc = yield* files.get(orgId, member, { path: "Company/Doc d1.md" });
      // Docs makes it private: no sync has run, and Files already keeps it from her.
      yield* sql`UPDATE avalon_docs SET sensitive = 1 WHERE record_id = 'd1'`;
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: doc.item.id }))).reason,
        "not_found",
      );
      assert.deepStrictEqual(yield* files.chips(orgId, member, [doc.item.id]), [
        { _tag: "locked", id: doc.item.id },
      ]);
      // An owner keeps it to the owners in Files; Docs sharing it again doesn't undo that.
      yield* sql`UPDATE avalon_docs SET sensitive = 0 WHERE record_id = 'd1'`;
      itemOf(yield* files.label(orgId, owner, doc.item.id, "owners"));
      yield* files.syncDoc(orgId, "d1");
      yield* files.syncDocs(orgId);
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: doc.item.id }))).reason,
        "not_found",
      );
    }));

  test("4. Money and From mail stay the owners' by rule, wherever they or their folders go", () =>
    Effect.gen(function* () {
      const { files, roleOf, sql, stateDir, widen } = yield* setup;
      const company = yield* roleOf("company");
      for (const role of ["money", "money.invoices", "mail"])
        assert.strictEqual(
          (yield* failure(files.setAudience(orgId, owner, yield* roleOf(role), "team"))).message,
          OWNERS_ALWAYS,
        );
      // Money opens to people with Money now; the refusal says so.
      assert.strictEqual(
        OWNERS_ALWAYS,
        "Money stays with the owners and people with Money, and From mail with the owners, wherever they are.",
      );
      // An inherited Money folder moved out by the owner's own choice is still the owners'.
      const bills = yield* roleOf("money.bills");
      itemOf(yield* widen(owner, [bills], company));
      assert.strictEqual(
        (yield* failure(files.list(orgId, member, { folderId: bills }))).reason,
        "not_found",
      );
      // What Avalon files there later is the owners' too, and keeps that wherever it goes.
      const photo = `${STORED_ID.attachmentDash}22222222-2222-4222-8222-222222222222-jpg`;
      NodeFS.mkdirSync(NodePath.join(stateDir, "attachments"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stateDir, "attachments", `${photo}.jpg`), "invented");
      yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
          file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
          added_by_person_id, added_at, state)
        VALUES (${orgId}, ${"c".repeat(64)}, ${photo}, 'chat', 'm', 'Cafe.jpg', 'image', 'image/jpeg',
          8, 'b', 0, 'finance', 'chat', 'w', ${rhea}, 0, 'read')`;
      yield* files.syncDocs(orgId);
      const [bill] = yield* sql<{
        id: string;
      }>`SELECT file_id AS id FROM avalon_files WHERE name = 'Cafe.jpg'`;
      itemOf(yield* widen(owner, [bill!.id], company));
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: bill!.id }))).reason,
        "not_found",
      );
      assert.strictEqual(
        (yield* failure(files.label(orgId, owner, bill!.id, null))).message,
        OWNERS_ALWAYS,
      );
    }));

  test("6. renaming onto a taken name never replaces bytes, and numbered uploads fit", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, textAt } = yield* setup;
      const company = yield* roleOf("company");
      const plan = yield* upload(owner, company, "Plan.txt", "indexed");
      yield* upload(owner, company, "Stray.txt", "other");
      assert.strictEqual(
        (yield* failure(files.rename(orgId, owner, plan.id, "Stray.txt"))).reason,
        "invalid_state",
      );
      assert.strictEqual(yield* textAt("Company/Stray.txt"), "other");
      assert.strictEqual(yield* textAt("Company/Plan.txt"), "indexed");
      // Undo of a rename can't clobber either.
      const renamed = batchOf(yield* files.rename(orgId, owner, plan.id, "Later.txt"));
      yield* upload(owner, company, "Plan.txt", "taken since");
      assert.strictEqual(
        (yield* failure(files.undo(orgId, owner, renamed))).reason,
        "invalid_state",
      );
      assert.strictEqual(yield* textAt("Company/Plan.txt"), "taken since");
      assert.strictEqual(yield* textAt("Company/Later.txt"), "indexed");
      const long = `${"x".repeat(251)}.txt`;
      yield* upload(owner, company, long, "one");
      assert.strictEqual(
        (yield* failure(files.rename(orgId, owner, plan.id, long))).reason,
        "invalid_state",
      );
      const second = yield* upload(owner, company, long, "two");
      assert.strictEqual(second.name, `${"x".repeat(247)} (2).txt`);
      assert.strictEqual(yield* textAt(`Company/${long}`), "one");
      assert.strictEqual(yield* textAt(`Company/${second.name}`), "two");
    }));

  test("7. a file id is never used again, so an old mention never opens a different file", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const first = yield* upload(owner, company, "First.txt", "1");
      itemOf(yield* files.trash(orgId, owner, [first.id]));
      yield* files.emptyTrash(
        orgId,
        owner,
        1,
        (yield* files.list(orgId, owner, { view: "trash" })).trashRevision,
      );
      const replacement = yield* upload(owner, company, "Replacement.txt", "2");
      assert.notStrictEqual(replacement.id, first.id);
      assert.deepStrictEqual(yield* files.chips(orgId, owner, [first.id]), [
        { _tag: "gone", id: first.id },
      ]);
    }));

  test("8. what a teammate sees never depends on how many hidden files there are", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      const company = yield* roleOf("company");
      const invoices = yield* roleOf("money.invoices");
      const seen = yield* upload(owner, company, "Seen.txt", "s");
      yield* TestClock.adjust(1000);
      for (let n = 0; n < 210; n += 1) yield* upload(owner, invoices, `INV-${n}.txt`, `${n}`);
      assert.deepStrictEqual(
        (yield* files.list(orgId, member, { view: "recent" })).items.map((item) => item.id),
        [seen.id],
      );
      assert.deepStrictEqual(
        (yield* files.search(orgId, member, ".txt")).hits.map((hit) => hit.item.id),
        [seen.id],
      );
      const lines = (yield* files.activity(orgId, member, { who: "people" })).changes;
      assert.deepStrictEqual(
        lines.map((line) => line.item.id),
        [seen.id],
      );
      // Ids and cursors carry no count: no running number of changes or files.
      assert.isFalse("seq" in lines[0]!);
      assert.notMatch(seen.id, /^F-[1-9]\d{0,3}$/);
      // A hidden file of the same name doesn't stop her or tell her it is there.
      const pay = yield* upload(owner, company, "Pay.txt", "p");
      itemOf(yield* files.label(orgId, owner, pay.id, "owners"));
      const mine = itemOf(yield* files.makeFolder(orgId, member, company, "Pay.txt"));
      assert.isString(mine.id);
      // Someone else's hidden batch reads as one that never was, done or not.
      const hiddenBatch = batchOf(yield* files.rename(orgId, owner, pay.id, "Pay 2.txt"));
      const missing = yield* failure(files.undo(orgId, member, "fb-missing"));
      const hidden = yield* failure(files.undo(orgId, member, hiddenBatch));
      yield* files.rename(orgId, member, mine.id, "Plans");
      yield* files.undo(orgId, owner, hiddenBatch);
      const undone = yield* failure(files.undo(orgId, member, hiddenBatch));
      assert.deepStrictEqual(
        [hidden, undone].map((error) => [error.reason, error.message]),
        [missing, missing].map((error) => [error.reason, error.message]),
      );
      // Her folder going to Trash takes only what she can see; the owners' file stays put.
      const shared = itemOf(yield* files.makeFolder(orgId, owner, company, "Shared"));
      const secret = yield* upload(owner, shared.id, "Secret.txt", "s");
      itemOf(yield* files.label(orgId, owner, secret.id, "owners"));
      itemOf(yield* files.trash(orgId, member, [shared.id]));
      const kept = yield* files.get(orgId, owner, { id: secret.id });
      assert.deepStrictEqual([kept.item.parentId, kept.item.trashed], [company, undefined]);
      // Path reads refuse when the viewer sees two items sharing a name, and never hint at hidden ones.
      const ownerInv = yield* upload(owner, company, "invoice.txt", "owners-only");
      itemOf(yield* files.label(orgId, owner, ownerInv.id, "owners"));
      const teamInv = yield* upload(member, company, "invoice.txt", "team-copy");
      const memberGot = yield* files.get(orgId, member, { path: "Company/invoice.txt" });
      assert.strictEqual(memberGot.item.id, teamInv.id);
      const ownerAmbig = yield* failure(files.get(orgId, owner, { path: "Company/invoice.txt" }));
      assert.strictEqual(ownerAmbig.reason, "invalid_state");
      assert.include(ownerAmbig.message, ownerInv.id);
      assert.include(ownerAmbig.message, teamInv.id);
      assert.include(ownerAmbig.message, "Pass id");
      // Direct id reads still open each file.
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: ownerInv.id })).item.id,
        ownerInv.id,
      );
      assert.strictEqual((yield* files.get(orgId, owner, { id: teamInv.id })).item.id, teamInv.id);
      // The name exactly as written wins; one that fits both only loosely refuses.
      const upper = yield* upload(owner, company, "Contract.txt", "upper");
      itemOf(yield* files.label(orgId, owner, upper.id, "owners"));
      const lower = yield* upload(member, company, "contract.txt", "lower");
      assert.strictEqual(
        (yield* files.get(orgId, owner, { path: "Company/Contract.txt" })).item.id,
        upper.id,
      );
      const caseAmbig = yield* failure(files.get(orgId, owner, { path: "Company/CONTRACT.txt" }));
      assert.strictEqual(caseAmbig.reason, "invalid_state");
      assert.include(caseAmbig.message, upper.id);
      assert.include(caseAmbig.message, lower.id);
      // Intermediate folder clash directs the caller to files_list with folderId; member descends cleanly.
      const ownerFolder = itemOf(yield* files.makeFolder(orgId, owner, company, "Projects"));
      itemOf(yield* files.setAudience(orgId, owner, ownerFolder.id, "owners"));
      const teamFolder = itemOf(yield* files.makeFolder(orgId, member, company, "Projects"));
      const brief = yield* upload(member, teamFolder.id, "brief.txt", "team-brief");
      assert.strictEqual(
        (yield* files.get(orgId, member, { path: "Company/Projects/brief.txt" })).item.id,
        brief.id,
      );
      const folderAmbig = yield* failure(
        files.get(orgId, owner, { path: "Company/Projects/brief.txt" }),
      );
      assert.strictEqual(folderAmbig.reason, "invalid_state");
      assert.include(folderAmbig.message, ownerFolder.id);
      assert.include(folderAmbig.message, teamFolder.id);
      assert.include(folderAmbig.message, "folderId");
      void sql;
    }));

  test("9. one file that can't be filed doesn't hold up the sweep; a doc's lost file is reported", () =>
    Effect.gen(function* () {
      const { files, sql } = yield* setup;
      yield* seedDoc(sql, "d1");
      yield* sql`UPDATE avalon_doc_versions SET body_kind = 'file', file_json = ${JSON.stringify({
        attachmentId: `${STORED_ID.attachmentDash}99999999-9999-4999-8999-999999999999-pdf`,
        name: "Gone.pdf",
        mimeType: "application/pdf",
        bytes: 1,
        sha256: "a".repeat(64),
        pages: null,
        recipe: null,
        inputsHash: "b".repeat(64),
        workerId: "w",
        number: null,
        draft: false,
      })} WHERE record_id = 'd1'`;
      yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
          file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
          added_by_person_id, added_at, state)
        VALUES (${orgId}, ${"d".repeat(64)}, ${`${STORED_ID.attachmentDash}88888888-8888-4888-8888-888888888888-jpg`},
          'chat', 'm', 'Gone.jpg', 'image', 'image/jpeg', 8, 'b', 0, 'finance', 'chat', 'w', ${rhea}, 0,
          'read')`;
      // The bill can't be kept without its file; the doc is filed, its bytes being Docs' own.
      const run = yield* files.syncDocs(orgId).pipe(Effect.timeout("5 seconds"));
      assert.strictEqual(run, 1);
      const report = yield* files.check(orgId, owner);
      assert.deepStrictEqual(
        report.problems.map((problem) => problem.problem),
        ["missing"],
      );
      void DAY;
    }));
});
