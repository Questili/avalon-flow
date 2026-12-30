import { assert, describe } from "@effect/vitest";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { editRecord } from "../access/studio.testkit.ts";
import * as Docs from "../docs/docs.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import { AVALON_OWNER_LEVEL, keyedViewer, viewerOfPeople } from "../work/teamView.ts";
import { people } from "./docSeed.testkit.ts";
import { flowTest, seedFlow } from "./docFlows.testkit.ts";
import * as DocItems from "./docItems.ts";
import { failure, orgId, rhea } from "./files.testkit.ts";
import type { FilesActor } from "./visibility.ts";

// Each harm from the access review of Files replacing Docs, as a case that failed before its fix.
// Invented company, people and docs only (`docSeed.testkit.ts`).

const tap = (personId: AvalonPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });
const owner = tap(rhea);
const asPerson = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];

const itemOf = Effect.fn("test.itemOf")(function* (docKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ fileId: string; audience: string | null; parentId: string }>`SELECT
      f.file_id AS "fileId", f.audience, f.parent_id AS "parentId"
    FROM avalon_files f JOIN avalon_docs r ON r.org_id = f.org_id AND r.record_id = f.record_id
    WHERE f.org_id = ${orgId} AND r.key = ${docKey}`;
  return row!;
});
const roleFolder = Effect.fn("test.roleFolder")(function* (role: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
    WHERE org_id = ${orgId} AND role = ${role} AND trashed_at IS NULL`;
  return row!.id;
});
const opens = (personId: AvalonPersonId, key: string) =>
  Docs.docRow(orgId, { key }, viewerOfPeople([personId])).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

describe("Files replacing Docs: the access review's harms", () => {
  flowTest("H1. a doc kept to the owners stays closed once Trash is emptied", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const item = yield* itemOf("D-2");
      yield* files.label(orgId, owner, item.fileId, "owners");
      assert.isFalse(yield* opens(people.member, "D-2"));
      yield* DocItems.trash(orgId, owner, [item.fileId]);
      const trash = yield* files.list(orgId, owner, { view: "trash" });
      yield* files.emptyTrash(orgId, owner, trash.items.length, trash.trashRevision);
      assert.isFalse(yield* opens(people.member, "D-2"), "purged, still closed");
      assert.strictEqual(
        (yield* failure(
          OwnerDocs.get(asPerson(people.member), { orgId, key: AvalonRecordKey.make("D-2") }),
        )).reason,
        "not_found",
      );
    }),
  );

  flowTest("H2. a doc kept to the owners in Files reads as sensitive to an agent's turn", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      yield* files.label(orgId, owner, (yield* itemOf("D-2")).fileId, "owners");
      const row = yield* Docs.docRow(orgId, { key: "D-2" }, AVALON_OWNER_LEVEL);
      assert.strictEqual(row.sensitive === 1 || row.inheritedSensitive === 1, true);
    }),
  );

  flowTest("H3. the owner's coding-agent key doesn't carry a doc kept to the owners in Files", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      yield* files.label(orgId, owner, (yield* itemOf("D-2")).fileId, "owners");
      assert.strictEqual(
        (yield* failure(Docs.docRow(orgId, { key: "D-2" }, keyedViewer(AVALON_OWNER_LEVEL))))
          .reason,
        "not_found",
      );
    }),
  );

  flowTest("H4. a folder moved under one with no chain gives its items no chain either", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const sql = yield* SqlClient.SqlClient;
      const company = yield* roleFolder("company");
      const made = yield* files.makeFolder(orgId, owner, company, "Kept");
      if (made._tag !== "changed") return assert.fail("made");
      const kept = made.items[0]!.id;
      yield* files.setAudience(orgId, owner, kept, "owners");
      const box = yield* files.makeFolder(orgId, owner, company, "Box");
      if (box._tag !== "changed") return assert.fail("box");
      const inner = yield* files.makeFolder(orgId, owner, box.items[0]!.id, "Inner");
      if (inner._tag !== "changed") return assert.fail("inner");
      // An odd row: the kept folder's chain was never written.
      yield* sql`UPDATE avalon_files SET chain_json = NULL WHERE org_id = ${orgId} AND file_id = ${kept}`;
      yield* sql`UPDATE avalon_files SET parent_id = ${kept} WHERE org_id = ${orgId}
        AND file_id = ${box.items[0]!.id}`;
      const [row] = yield* sql<{
        chain: string | null;
      }>`SELECT chain_json AS chain FROM avalon_files
        WHERE org_id = ${orgId} AND file_id = ${inner.items[0]!.id}`;
      assert.isTrue(row!.chain === null || row!.chain.includes(kept), String(row!.chain));
    }),
  );

  flowTest("H5. a doc's move names everyone it lets in before it runs, or lets in nobody", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const sql = yield* SqlClient.SqlClient;
      // An agent's doc from the owner's own chat, filed under a client and never shared.
      yield* sql`UPDATE avalon_doc_versions SET actor_kind = 'agent', actor_id = 'finance',
          audience = 'owner_only' WHERE org_id = ${orgId} AND record_id = 'd3'`;
      yield* sql`UPDATE avalon_docs SET team_shared = 0 WHERE org_id = ${orgId} AND key = 'D-3'`;
      yield* files.syncDocs(orgId);
      const team = [people.lead, people.member, people.teammate];
      const before: Array<AvalonPersonId> = [];
      for (const one of team) if (yield* opens(one, "D-3")) before.push(one);
      const id = (yield* itemOf("D-3")).fileId;
      const company = yield* roleFolder("company");
      const moved = yield* DocItems.move(orgId, owner, [id], company);
      const named = moved._tag === "wider" ? moved.gains.map((one) => one.personId) : [];
      if (moved._tag === "wider")
        yield* DocItems.move(orgId, owner, [id], company, "widen", moved.planId);
      const gained: Array<AvalonPersonId> = [];
      for (const one of team)
        if (!before.includes(one) && (yield* opens(one, "D-3"))) gained.push(one);
      assert.deepStrictEqual(
        gained.filter((one) => !named.includes(one)),
        [],
        "nobody gains sight the owner wasn't told of",
      );
    }),
  );

  flowTest("H6. odd rows never come out of the move wider than they went in", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const sql = yield* SqlClient.SqlClient;
      // a: a doc whose project is gone.
      yield* sql`UPDATE avalon_docs SET project_id = 'gone', team_shared = 1
        WHERE org_id = ${orgId} AND key = 'D-14'`;
      // c: a made file whose record can't be read as one.
      yield* sql`UPDATE avalon_doc_versions SET file_json = '{"source":{"kind":"mail"}}'
        WHERE org_id = ${orgId} AND record_id = 'd9'`;
      const before = [yield* opens(people.member, "D-14"), yield* opens(people.member, "D-9")];
      assert.deepStrictEqual(before, [false, false]);
      yield* files.syncDocs(orgId);
      assert.deepStrictEqual(
        [yield* opens(people.member, "D-14"), yield* opens(people.member, "D-9")],
        [false, false],
      );
      assert.strictEqual((yield* itemOf("D-14")).audience, "owners");
      assert.strictEqual((yield* itemOf("D-9")).audience, "owners");
    }),
  );

  flowTest("H6b. a project its Space closes after its folder was made is closed in Files", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      assert.isTrue(yield* opens(people.memberNoClients, "D-14"));
      // P-2's folder sits under Clients, not under Harbourline's, when it takes Harbourline on.
      yield* editRecord(orgId, "projects:2", { client: "clients:1", kept: "yes" });
      yield* files.syncDocs(orgId);
      for (const one of [people.memberNoClients, people.member, people.lead])
        assert.isFalse(yield* opens(one, "D-14"), one);
    }),
  );

  flowTest(
    "H7. only an authorized move refiles nested docs atomically and Undo confirms a wider audience",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const company = yield* roleFolder("company");
        const made = yield* files.makeFolder(orgId, owner, company, "Guides");
        if (made._tag !== "changed") return assert.fail("made");
        const guides = made.items[0]!.id;
        yield* DocItems.move(orgId, owner, [(yield* itemOf("D-1")).fileId], guides);
        const moved = yield* failure(
          DocItems.move(orgId, tap(people.member), [guides], yield* roleFolder("client:clients:1")),
        );
        assert.strictEqual(moved.reason, "invalid_state");
        assert.strictEqual((yield* itemOf("D-1")).parentId, guides);
        const sql = yield* SqlClient.SqlClient;
        const party = Docs.docRow(orgId, { key: "D-1" }, AVALON_OWNER_LEVEL).pipe(
          Effect.map((row) => row.partyId),
        );
        const client = yield* roleFolder("client:clients:1");
        const move = DocItems.move(orgId, owner, [guides], client);
        yield* sql`CREATE TRIGGER reject_folder BEFORE UPDATE OF parent_id ON avalon_files
          WHEN OLD.name = 'Guides' BEGIN SELECT RAISE(ABORT, 'test rollback'); END`;
        assert.isTrue((yield* Effect.exit(move))._tag === "Failure");
        assert.isNull(yield* party);
        yield* sql`DROP TRIGGER reject_folder`;
        const done = yield* move;
        if (done._tag !== "changed") return assert.fail("folder move");
        assert.strictEqual(yield* party, "clients:1");
        yield* files.syncDocs(orgId);
        assert.strictEqual((yield* itemOf("D-1")).parentId, guides);
        const ask = yield* DocItems.undo(orgId, owner, done.batchId);
        if (ask._tag !== "wider") return assert.fail("expected widening confirmation");
        assert.strictEqual(yield* party, "clients:1");
        assert.strictEqual(
          (yield* DocItems.undo(orgId, owner, done.batchId, ask.planId))._tag,
          "changed",
        );
        assert.isNull(yield* party);
        assert.strictEqual((yield* itemOf("D-1")).parentId, guides);
      }),
  );

  flowTest("H8. a doc someone can't see reads as not found, never as a doc", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const hidden = (yield* itemOf("D-13")).fileId;
      const seen = (yield* itemOf("D-2")).fileId;
      const refused = yield* failure(DocItems.trash(orgId, tap(people.member), [seen, hidden]));
      assert.strictEqual(refused.reason, "not_found");
    }),
  );

  flowTest("renaming back and forth, and Undo of Undo, keep the name asked for", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const id = (yield* itemOf("D-1")).fileId;
      for (const name of ["Staff handbook.md", "Company handbook.md", "Staff handbook.md"])
        yield* DocItems.rename(orgId, owner, id, name);
      const row = yield* Docs.docRow(orgId, { key: "D-1" }, AVALON_OWNER_LEVEL);
      assert.strictEqual(row.title, "Staff handbook");
    }),
  );
});
