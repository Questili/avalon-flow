// oxlint-disable effecttsgo/node-builtin-import -- the tests look at which uploads are left on disk.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import {
  AvalonAgentId,
  type AvalonAttachment,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEngineActResult, AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonAttachmentStore } from "../../chat/AvalonAttachmentStore.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import {
  failure,
  type filesTest as FilesTest,
  filesTest,
  meera,
  member,
  orgId,
  owner,
  rhea,
  setup,
} from "../../files/files.testkit.ts";
import { save } from "../../files/agentSave.ts";
import { seedFilesTurn } from "../../files/agentTurn.testkit.ts";
import { type FilesActor, AvalonFiles } from "../../files/AvalonFiles.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import { markOutside } from "../../lead/OutsideContent.ts";
import { checkActPlan, prepareActCard, runActPlan } from "../build/actCard.ts";
import { filesGiven, fromChat } from "../build/agentFiles.ts";
import { makeSpaceBuild, SpaceBuildHost } from "../build/build.ts";
import { memoryDrafts } from "../build/drafts.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { adoptFiles } from "./adopt.ts";
import * as SpaceFiles from "./SpaceFiles.ts";

const test: ReturnType<typeof FilesTest> = filesTest();
const dev = AvalonPersonId.make("dev");
const devTap: FilesActor = { _tag: "person", personId: dev, ownTap: true };
const as = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId } as PersonIdentity,
];

/** Papers, some of whose files a reader isn't shown, and receipts that never change. */
const PAPERS = `
space: papers
name: Papers
kinds:
  papers:
    title: name
    fields:
      name: {type: text, need: true}
      holder: {type: person}
      scan: {type: file}
      pages: {type: file, many: true}
      secret: {type: file}
  receipts:
    title: name
    posted: true
    fields:
      name: {type: text, need: true}
      proof: {type: file}
roles:
  reader:
    papers: {see: all, show: [name, scan, pages]}
    receipts: {see: all, show: all}
  clerk:
    papers: {see: all, show: all, do: [add, edit]}
  own:
    papers: {see: holder = me, show: all}
`;

const renderer = AvalonDocRenderer.of({
  render: () => Effect.succeed({ _tag: "failed", reason: "unused" }),
  drawable: () => Effect.undefined,
  store: () => Effect.succeed("unused"),
  sheet: () => Effect.succeed({ _tag: "failed", reason: "unused" }),
});

const start = Effect.gen(function* () {
  const kit = yield* setup;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${dev}, ${orgId}, 'dev', 'Dev', '2026-11-01T00:00:00Z', 'member')`;
  const context = yield* Layer.build(
    SpaceFiles.layer.pipe(
      Layer.provideMerge(SpaceEngine.layer),
      Layer.provideMerge(SpaceRecords.layer),
      Layer.provide(Layer.succeed(AvalonFiles, kit.files)),
      Layer.provide(Layer.succeed(AvalonAttachmentStore, kit.attachments)),
      Layer.provide(NodeServices.layer),
    ),
  );
  const [store, engine, spaceFiles] = yield* Effect.all([
    SpaceRecords.SpaceRecords,
    SpaceEngine.SpaceEngine,
    SpaceFiles.SpaceFiles,
  ]).pipe(Effect.provide(context));
  const publish = Effect.fnUntraced(function* (body: string, version = 1) {
    const { definition } = yield* store.company(orgId);
    const done = yield* store.publish(orgId, {
      sources: [{ space: "papers", version, body }],
      over: definition,
      checkId: "check",
      by: rhea,
    });
    assert.isTrue(done.ok, JSON.stringify(done));
  });
  yield* publish(PAPERS);
  const role = (person: AvalonPersonId, ...roles: ReadonlyArray<string>) =>
    store.setRoles(orgId, { space: "papers", person, roles, by: rhea });
  let n = 0;
  const act = (
    person: AvalonPersonId,
    commands: ReadonlyArray<AvalonEngineCommand>,
    uploads: ReadonlyArray<AvalonAttachment> = [],
    requestId = `r${(n += 1)}`,
  ) => spaceFiles.act(as(person), { orgId, requestId, commands, uploads }, "session:test");
  const ids = (answer: AvalonEngineActResult) => {
    if (answer._tag !== "done") throw new Error(JSON.stringify(answer));
    return answer.wrote.map((one) => one.id);
  };
  const cell = (id: string, field: string) =>
    store
      .record(orgId, { id: rhea, owner: true, roles: [] }, id)
      .pipe(Effect.map((row) => row?.cells[field] as string));
  const opens = (actor: FilesActor, id: string) =>
    kit.files.bytesFor(orgId, actor, id).pipe(Effect.map((stored) => stored !== undefined));
  /** A paper with a new file in one field, added by the owner. */
  const paper = Effect.fnUntraced(function* (field: string, name: string, more = {}) {
    const file = kit.pending(name, `the words of ${name}`);
    const [id] = ids(
      yield* act(
        rhea,
        [{ do: "add", kind: "papers", with: { name: `A ${field}`, [field]: file.id, ...more } }],
        [file],
      ),
    );
    return { id: id!, file: yield* cell(id!, field) };
  });
  return { ...kit, store, engine, spaceFiles, act, ids, cell, opens, paper, role, publish };
});

describe("files on records", () => {
  test("a file opens for whoever may read its field, for exactly as long as they may", () =>
    Effect.gen(function* () {
      const { files, opens, paper, role, act } = yield* start;
      const { id, file } = yield* paper("scan", "Lease.txt", { holder: dev });
      assert.match(file, /^F-\d+$/);
      assert.isTrue(yield* opens(owner, file));
      assert.isFalse(yield* opens(member, file), "no role");
      yield* role(meera, "reader");
      assert.isTrue(yield* opens(member, file), "reads the field");
      assert.strictEqual((yield* files.get(orgId, member, { id: file })).item.name, "Lease.txt");
      yield* role(meera);
      assert.isFalse(yield* opens(member, file), "role taken away");
      yield* role(dev, "own");
      assert.isTrue(yield* opens(devTap, file), "their own record");
      yield* act(rhea, [{ do: "edit", id, with: { holder: meera } }]);
      assert.isFalse(yield* opens(devTap, file), "no longer theirs");
    }));

  test("a field hidden from a role hides its file, its name and that there is one", () =>
    Effect.gen(function* () {
      const { files, opens, paper, role, engine } = yield* start;
      yield* role(meera, "reader");
      const shown = yield* paper("scan", "Shown.txt");
      const hidden = yield* paper("secret", "Hidden terms.txt");
      assert.isTrue(yield* opens(member, shown.file));
      assert.isFalse(yield* opens(member, hidden.file));
      const missing = yield* failure(files.get(orgId, member, { id: "F-1" }));
      const refused = yield* failure(files.get(orgId, member, { id: hidden.file }));
      assert.deepStrictEqual([refused.reason, refused.message], [missing.reason, missing.message]);
      assert.deepStrictEqual(yield* files.chips(orgId, member, [hidden.file]), [
        { _tag: "locked", id: hidden.file },
      ]);
      const page = yield* engine.page(as(meera), { orgId, space: "papers", record: hidden.id });
      assert.notInclude(JSON.stringify(page), "Hidden terms.txt");
      assert.notInclude(JSON.stringify(page), hidden.file);
      assert.deepStrictEqual((yield* files.search(orgId, member, "terms")).hits, []);
      assert.lengthOf((yield* files.search(orgId, member, "shown")).hits, 1);
      const recent = yield* files.list(orgId, member, { view: "recent" });
      assert.deepStrictEqual(
        recent.items.map((item) => item.name),
        ["Shown.txt"],
      );
      const page2 = yield* engine.page(as(meera), { orgId, space: "papers", record: shown.id });
      assert.include(JSON.stringify(page2), '"mimeType":"text/plain"');
    }));

  test("Files shows the Space's folder to who can open the Space, and only what they may read", () =>
    Effect.gen(function* () {
      const { files, paper, role } = yield* start;
      yield* paper("scan", "Shown.txt");
      yield* paper("secret", "Hidden.txt");
      const folder = Effect.fnUntraced(function* (actor: FilesActor) {
        const top = yield* files.list(orgId, actor, {});
        const all = top.items.find((item) => item.name === "Spaces")!;
        const spaces = yield* files.list(orgId, actor, { folderId: all.id });
        const papers = spaces.items.find((item) => item.name === "Papers");
        return papers === undefined
          ? undefined
          : (yield* files.list(orgId, actor, { folderId: papers.id })).items;
      });
      assert.isUndefined(yield* folder(member), "a Space they can't open is never named");
      yield* role(meera, "reader");
      const seen = yield* folder(member);
      assert.deepStrictEqual(
        seen?.map((item) => [item.name, item.bySpace]),
        [["Shown.txt", true]],
      );
      assert.lengthOf((yield* folder(owner))!, 2);
      // To read there, and to change on the record.
      assert.strictEqual(
        (yield* failure(files.rename(orgId, member, seen![0]!.id, "Mine.txt"))).reason,
        "not_allowed",
      );
      assert.strictEqual(
        (yield* failure(files.trash(orgId, member, [seen![0]!.id]))).reason,
        "not_allowed",
      );
    }));

  test("a file someone can't open can't be put on a record, and says nothing about itself", () =>
    Effect.gen(function* () {
      const { roleOf, upload, role, act, ids, cell, opens } = yield* start;
      yield* role(meera, "clerk");
      const secret = yield* upload(owner, yield* roleOf("money"), "Pay.txt", "pay");
      const put = (file: string) =>
        act(meera, [{ do: "add", kind: "papers", with: { name: "x", scan: file } }]);
      const answers = [
        yield* put(secret.id),
        yield* put("F-1"),
        yield* put(`${STORED_ID.attachmentDash}guess`),
        // On a record the same request adds, by the name it gives it.
        yield* act(meera, [
          { do: "add", kind: "papers", as: "p", with: { name: "x" } },
          { do: "edit", id: "$p", with: { scan: secret.id } },
        ]),
      ];
      for (const answer of answers)
        assert.deepInclude(answer, { _tag: "refused", say: "You can't open this file." });
      assert.isFalse(yield* opens(member, secret.id));
      // One of the team's own goes on, and opens for whoever reads the record.
      const plain = yield* upload(owner, yield* roleOf("company"), "Plan.txt", "plan");
      const [id] = ids(yield* put(plain.id));
      assert.strictEqual(yield* cell(id!, "scan"), plain.id);
      // Naming the file on a record they can't see is refused as that record is.
      yield* role(meera, "own");
      const hidden = yield* act(meera, [{ do: "edit", id: id!, with: { scan: secret.id } }]);
      const none = yield* act(meera, [{ do: "edit", id: "papers:99", with: { scan: secret.id } }]);
      assert.deepStrictEqual(
        [hidden._tag === "refused" && hidden.say, none._tag === "refused" && none.say],
        ["Not found.", "Not found."],
      );
    }));

  test("an upload is filed and put on the record together, or not at all, and a resend changes nothing", () =>
    Effect.gen(function* () {
      const { sql, pending, pendingDir, role, act, ids, cell, stateDir } = yield* start;
      yield* role(meera, "reader");
      const count = sql<{ n: number }>`SELECT count(*) AS n FROM avalon_files
        WHERE kind = 'file'`.pipe(Effect.map((rows) => rows[0]!.n));
      const file = pending("Scan.txt", "scan");
      const add: ReadonlyArray<AvalonEngineCommand> = [
        { do: "add", kind: "papers", with: { name: "Scan", scan: file.id, pages: [file.id] } },
      ];
      assert.strictEqual((yield* act(meera, add, [file], "same"))._tag, "refused");
      assert.strictEqual(yield* count, 0);
      assert.include(NodeFS.readdirSync(pendingDir), file.id, "still there to send again");
      yield* role(meera, "clerk");
      const first = yield* act(meera, add, [file], "same");
      const [id] = ids(first);
      assert.deepStrictEqual(yield* act(meera, add, [file], "same"), first);
      assert.strictEqual(yield* count, 1);
      assert.deepStrictEqual(yield* cell(id!, "pages"), [yield* cell(id!, "scan")] as never);
      assert.deepStrictEqual(NodeFS.readdirSync(`${stateDir}/attachments`), []);
      // Someone else naming that upload gets no file by it.
      const other = yield* act(rhea, add, []);
      assert.strictEqual(other._tag, "refused");
    }));

  test("taking a file off, deleting it in Files and sharing it lose nothing", () =>
    Effect.gen(function* () {
      const { files, opens, paper, role, act, ids, cell } = yield* start;
      yield* role(meera, "clerk");
      const { id, file } = yield* paper("scan", "Lease.txt");
      const [second] = ids(
        yield* act(meera, [{ do: "add", kind: "papers", with: { name: "Two", scan: file } }]),
      );
      // Deleted in Files, it still opens on the records, and emptying Trash keeps it.
      yield* files.trash(orgId, owner, [file]);
      assert.isTrue(yield* opens(member, file));
      assert.isTrue(yield* opens(owner, file));
      const trash = yield* files.list(orgId, owner, { view: "trash" });
      assert.deepInclude(trash.items[0]!.trashed!, { onRecord: true });
      assert.isUndefined(trash.items[0]!.trashed!.daysLeft);
      const emptied = yield* files.emptyTrash(orgId, owner, 1, trash.trashRevision);
      assert.deepStrictEqual(emptied, { removed: 0, kept: 1 });
      assert.isTrue(yield* opens(member, file));
      // Off one record, it stays on the other; off both, it is the owners' in Files.
      yield* act(meera, [{ do: "edit", id, with: { scan: null } }]);
      assert.isTrue(yield* opens(member, file));
      yield* act(meera, [{ do: "edit", id: second!, with: { scan: null } }]);
      assert.isFalse(yield* opens(member, file));
      // Whoever took it off can put it back where it was, and nowhere else.
      const elsewhere = yield* act(meera, [{ do: "edit", id, with: { secret: file } }]);
      assert.strictEqual(elsewhere._tag, "refused");
      ids(yield* act(meera, [{ do: "edit", id, with: { scan: file } }]));
      assert.strictEqual(yield* cell(id, "scan"), file);
      assert.isTrue(yield* opens(member, file));
      // Taken off by somebody else, it is no longer theirs to put back.
      ids(yield* act(rhea, [{ do: "edit", id, with: { scan: null } }]));
      const again = yield* act(meera, [{ do: "edit", id, with: { scan: file } }]);
      assert.deepInclude(again, { _tag: "refused", say: "You can't open this file." });
      assert.isFalse(yield* opens(member, file));
    }));

  test("a reversed record and a field that is gone stop opening their files", () =>
    Effect.gen(function* () {
      const { opens, role, act, ids, cell, pending, paper, publish } = yield* start;
      yield* role(meera, "reader");
      const file = pending("Proof.txt", "proof");
      const [id] = ids(
        yield* act(
          rhea,
          [{ do: "add", kind: "receipts", with: { name: "One", proof: file.id } }],
          [file],
        ),
      );
      const proof = yield* cell(id!, "proof");
      assert.isTrue(yield* opens(member, proof));
      ids(yield* act(rhea, [{ do: "reverse", id: id! }]));
      assert.isFalse(yield* opens(member, proof));
      const scan = yield* paper("scan", "Scan.txt");
      assert.isTrue(yield* opens(member, scan.file));
      const without = PAPERS.replace("      scan: {type: file}\n", "").replace(
        "scan, pages",
        "pages",
      );
      yield* publish(without, 2);
      assert.isFalse(yield* opens(member, scan.file));
      yield* publish(PAPERS, 1);
      assert.isTrue(yield* opens(member, scan.file), "back with its field");
    }));

  test("an agent puts a chat's file, one from Files and one it wrote on a record, with their marks", () =>
    Effect.gen(function* () {
      const kit = yield* start;
      const { files, sql, store, spaceFiles, stateDir, role, act, ids, cell, opens, upload } = kit;
      const turn = yield* seedFilesTurn(false);
      yield* role(meera, "reader");
      const [id] = ids(yield* act(rhea, [{ do: "add", kind: "papers", with: { name: "Lease" } }]));
      const sent = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000aa-txt`;
      NodeFS.mkdirSync(`${stateDir}/attachments`, { recursive: true });
      NodeFS.writeFileSync(`${stateDir}/attachments/${sent}.txt`, "signed");
      yield* sql`UPDATE avalon_messages SET attachments_json =
        json_array(json_object('id', ${sent}, 'name', 'Signed.txt', 'mimeType', 'text/plain'))`;
      yield* sql`INSERT OR IGNORE INTO avalon_message_attachments (org_id, message_id, chat_id, attachment_id)
        SELECT org_id, message_id, chat_id, ${sent} FROM avalon_messages`;
      const build = makeSpaceBuild({
        store,
        drafts: memoryDrafts(),
        engine: "test",
        people: () => Effect.succeed([]),
        check: () => Stream.empty,
      });
      const layer = Layer.mergeAll(
        turn.identity,
        Layer.succeed(AvalonFiles, files),
        Layer.succeed(SpaceFiles.SpaceFiles, spaceFiles),
        Layer.succeed(SpaceBuildHost, build),
        Layer.succeed(AvalonDocRenderer, renderer),
      );
      const lead = {
        orgId,
        agentId: AvalonAgentId.make("finance"),
        wakeupId: "files-test-wakeup",
      };
      const { c } = yield* store.company(orgId);
      const who = yield* store.who(orgId, { id: rhea, owner: true });
      const give = Effect.fnUntraced(function* (file: string, field = "scan") {
        const given = yield* filesGiven(orgId, lead, store, who, c, [
          { do: "edit", id: id!, with: { [field]: file } },
        ]);
        const request = {
          orgId,
          who,
          turn: lead,
          commands: given.commands,
          files: fromChat(given.files),
          requestId: `do-${file}-${field}`,
          via: "turn:files-test-wakeup",
        };
        const done = yield* spaceFiles.agentAct(request);
        assert.deepInclude(done, { ok: true });
        return { ...given, request };
      });

      // Sent in the chat: filed with the Space's files, and open to who reads the field.
      const { request, tap } = yield* give("signed.TXT");
      assert.deepStrictEqual(tap, []);
      const scan = yield* cell(id!, "scan");
      assert.strictEqual((yield* files.get(orgId, owner, { id: scan })).item.name, "Signed.txt");
      assert.isTrue(yield* opens(member, scan));
      assert.deepInclude(yield* spaceFiles.agentAct(request), { ok: true, repeat: true });

      // One of the owners' own files opens to more people there, so it waits for a tap.
      const pay = yield* upload(owner, yield* kit.roleOf("money"), "Pay.txt", "pay");
      const ask = (file: string, field: string) =>
        filesGiven(orgId, lead, store, who, c, [{ do: "edit", id: id!, with: { [field]: file } }]);
      assert.lengthOf((yield* ask(pay.id, "scan")).tap, 1);
      assert.lengthOf((yield* ask(pay.id, "secret")).tap, 0, "nobody else reads this field");
      const none = yield* failure(ask("Nothing.txt", "scan"));
      assert.include(none.message, "in this chat");

      // On a card, the file is named to the person and filed only by their tap.
      const posted = yield* filesGiven(orgId, lead, store, who, c, [
        { do: "add", kind: "receipts", with: { name: "Rent", proof: "Signed.txt" } },
      ]);
      const card = yield* prepareActCard({
        orgId,
        askerId: rhea,
        owner: true,
        draw: { ...lead, ceiling: "owner", people: [rhea], askers: [rhea] },
        ...posted,
      }).pipe(Effect.provide(layer));
      assert.include(card.detail, "Signed.txt");
      const tapping = { orgId, personId: rhea, owner: true, widgetId: "w" };
      const tapped = yield* sql
        .withTransaction(
          Effect.andThen(checkActPlan(tapping, card.plan), runActPlan(tapping, card.plan)),
        )
        .pipe(Effect.provide(layer));
      assert.isFalse(tapped.stale, tapped.outcome.text);
      const proof = yield* cell("receipts:1", "proof");
      assert.match(proof, /^F-/);
      assert.strictEqual(proof, scan, "one turn files one chat file once");

      // Written by the agent after it read something from outside: the file keeps that mark.
      const write = (field: string, name: string) =>
        save(turn.scope, { target: { record: id!, field, name }, text: "What they said" }).pipe(
          Effect.provide(layer),
        );
      yield* markOutside(lead, "files-read", [{ k: "service", label: "an outside file" }]);
      const wrote = yield* write("pages", "Notes.txt");
      assert.deepStrictEqual(yield* cell(id!, "pages"), [wrote.id] as never);
      const item = (yield* files.get(orgId, owner, { id: wrote.id })).item;
      assert.deepInclude(item, { name: "Notes.txt", untrusted: true });
      assert.deepStrictEqual(yield* write("pages", "Notes.txt"), wrote, "the same call again");
      assert.include((yield* failure(write("name", "Notes.txt"))).message, "no file field");
    }));

  test("a file a record brought from before Spaces is filed by itself, and opens as any other", () =>
    Effect.gen(function* () {
      const { files, sql, stateDir, role, act, ids, engine, opens } = yield* start;
      yield* role(meera, "reader");
      const [id] = ids(yield* act(rhea, [{ do: "add", kind: "papers", with: { name: "Old" } }]));
      const old = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000bb-txt`;
      NodeFS.mkdirSync(`${stateDir}/attachments`, { recursive: true });
      NodeFS.writeFileSync(`${stateDir}/attachments/${old}.txt`, "old words");
      yield* sql`INSERT INTO avalon_kept_files (attachment_id, org_id, name, mime_type, kept_at)
        VALUES (${old}, ${orgId}, 'Deed.txt', 'text/plain', 1)`;
      const [at] = yield* sql<{ kind: number; field: number }>`SELECT f.kind, f.field
        FROM avalon_engine_fields f JOIN avalon_engine_kinds k ON k.kind = f.kind
        WHERE k.name = 'papers' AND f.name = 'scan'`;
      yield* sql.unsafe(`UPDATE avalon_k_${at!.kind} SET f_${at!.field} = ?`, [old]);
      // A tap arriving before the first sweep cannot warm Files in a transaction that may roll back.
      const busy = yield* failure(sql.withTransaction(files.ensureTree(orgId)));
      assert.strictEqual(busy.reason, "conflict");
      assert.strictEqual(yield* adoptFiles(files.own, orgId), 0);
      const page = yield* engine.page(as(meera), { orgId, space: "papers", record: id! });
      const [, file = "", name] =
        /"id":"(F-\d+)","name":"(Deed\.txt)"/.exec(JSON.stringify(page)) ?? [];
      assert.strictEqual(name, "Deed.txt");
      assert.isTrue(yield* opens(member, file));
      assert.strictEqual(yield* files.syncDocs(orgId), 0);
      const all = yield* sql`SELECT 1 FROM avalon_files WHERE kind = 'file'`;
      assert.lengthOf(all, 1, "filed once");
      const mailed = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000cc-txt`;
      NodeFS.writeFileSync(`${stateDir}/attachments/${mailed}.txt`, "a sender's words");
      yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
          file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
          added_by_person_id, added_at, state, mail_from, mail_at)
        VALUES (${orgId}, 'ff', ${mailed}, 'c', 'm', 'Bill.txt', 'file', 'text/plain', 16, 'b', 0,
          'finance', 'c', 'w', ${rhea}, 1, 'waiting', 'sender@example.com', 1)`;
      yield* sql.unsafe(`UPDATE avalon_k_${at!.kind} SET f_${at!.field} = ?`, [mailed]);
      yield* files.syncDocs(orgId);
      const [bill] = yield* sql<{ untrusted: number }>`SELECT untrusted FROM avalon_files
        WHERE name = 'Bill.txt'`;
      assert.strictEqual(bill?.untrusted, 1, "a file that came by mail keeps its outside mark");
      // The pages of an old invoice were all made under one name: each says its number, and is a PDF.
      const sent = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000dd-pdf`;
      NodeFS.writeFileSync(`${stateDir}/attachments/${sent}.pdf`, "%PDF-1.7");
      const made = JSON.stringify({
        name: "invoice.pdf",
        mimeType: "application/pdf",
        recipe: {},
        number: "INV/7",
      });
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'rec_doc', 'D-7', 'Invoice', 'person', ${rhea}, 'person', 'x', 1, 1)`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at, file_attachment_id, file_json)
        VALUES (${orgId}, 'rec_doc', 2, 'file', 'Invoice', 'rewritten', '', '[]', 'person', 'owner',
          'rd-1', 1, ${sent}, ${made})`;
      yield* sql.unsafe(`UPDATE avalon_k_${at!.kind} SET f_${at!.field} = ?`, [sent]);
      yield* files.syncDocs(orgId);
      const pdf = yield* sql`SELECT name FROM avalon_files WHERE mime_type = 'application/pdf'`;
      assert.deepStrictEqual(pdf, [{ name: "Invoice INV-7, version 2.pdf" }]);
      yield* role(meera);
      assert.isFalse(yield* opens(member, file));
    }));
});
