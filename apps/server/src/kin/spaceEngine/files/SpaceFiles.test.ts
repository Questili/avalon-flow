// oxlint-disable effecttsgo/node-builtin-import -- the tests look at which uploads are left on disk.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import {
  type KinAttachment,
  type KinEngineActResult,
  type KinEngineCommand,
  KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { KinAttachmentStore } from "../../chat/KinAttachmentStore.ts";
import type { PersonIdentity } from "../../chat/KinIdentity.ts";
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
import { type FilesActor, KinFiles } from "../../files/KinFiles.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceFiles from "./SpaceFiles.ts";

const test: ReturnType<typeof FilesTest> = filesTest();
const dev = KinPersonId.make("dev");
const devTap: FilesActor = { _tag: "person", personId: dev, ownTap: true };
const as = (personId: KinPersonId): ReadonlyArray<PersonIdentity> => [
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

const start = Effect.gen(function* () {
  const kit = yield* setup;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${dev}, ${orgId}, 'dev', 'Dev', '2026-11-01T00:00:00Z', 'member')`;
  const context = yield* Layer.build(
    SpaceFiles.layer.pipe(
      Layer.provideMerge(SpaceEngine.layer),
      Layer.provideMerge(SpaceRecords.layer),
      Layer.provide(Layer.succeed(KinFiles, kit.files)),
      Layer.provide(Layer.succeed(KinAttachmentStore, kit.attachments)),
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
  const role = (person: KinPersonId, ...roles: ReadonlyArray<string>) =>
    store.setRoles(orgId, { space: "papers", person, roles, by: rhea });
  let n = 0;
  const act = (
    person: KinPersonId,
    commands: ReadonlyArray<KinEngineCommand>,
    uploads: ReadonlyArray<KinAttachment> = [],
    requestId = `r${(n += 1)}`,
  ) => spaceFiles.act(as(person), { orgId, requestId, commands, uploads }, "session:test");
  const ids = (answer: KinEngineActResult) => {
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
  return { ...kit, store, engine, act, ids, cell, opens, paper, role, publish };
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
        yield* put("kin-chat-guess"),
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
      const count = sql<{ n: number }>`SELECT count(*) AS n FROM kin_files
        WHERE kind = 'file'`.pipe(Effect.map((rows) => rows[0]!.n));
      const file = pending("Scan.txt", "scan");
      const add: ReadonlyArray<KinEngineCommand> = [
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
      assert.strictEqual(emptied.removed, 0);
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
});
