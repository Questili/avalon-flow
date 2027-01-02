import { assert, describe } from "@effect/vitest";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFilesChangeResult } from "@t3tools/contracts/avalonFiles";
import { AvalonRpcs } from "@t3tools/contracts/avalonRpcs";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { keepRecord } from "../access/studio.testkit.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { servedWsRpcGroup } from "../rpcHandlers.ts";
import * as Docs from "../docs/docs.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { people } from "./docSeed.testkit.ts";
import { agentOn, flowTest, seedFlow } from "./docFlows.testkit.ts";
import * as DocItems from "./docItems.ts";
import { failure, orgId, rhea, onPage } from "./files.testkit.ts";
import type { FilesActor } from "./visibility.ts";

const tap = (personId: AvalonPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });
const owner = tap(rhea);
const asPerson = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];
const key = (k: string) => AvalonRecordKey.make(k);

/** A doc's file as Files holds it, read straight from its row: nobody opened Files first. */
const itemOf = Effect.fn("test.itemOf")(function* (docKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    fileId: string;
    name: string;
    docVersion: number;
    trashedAt: number | null;
    audience: string | null;
    trashedBy: string | null;
  }>`SELECT f.file_id AS "fileId", f.name, f.doc_version AS "docVersion",
      f.trashed_at AS "trashedAt", f.audience, f.trashed_by_id AS "trashedBy"
    FROM avalon_files f JOIN avalon_docs r ON r.org_id = f.org_id AND r.record_id = f.record_id
    WHERE f.org_id = ${orgId} AND r.key = ${docKey}`;
  return row!;
});
/** Where an item sits, as a person reads its path: `Clients › Harbourline`. */
const folderOf = Effect.fn("test.folderOf")(function* (docKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const { fileId } = yield* itemOf(docKey);
  const rows = yield* sql<{ name: string; depth: number }>`WITH RECURSIVE up(file_id, depth) AS (
      SELECT parent_id, 0 FROM avalon_files WHERE org_id = ${orgId} AND file_id = ${fileId}
      UNION SELECT k.parent_id, up.depth + 1 FROM avalon_files k JOIN up ON k.file_id = up.file_id
        WHERE k.org_id = ${orgId} AND k.parent_id IS NOT NULL
    )
    SELECT f.name, up.depth FROM up JOIN avalon_files f ON f.org_id = ${orgId} AND f.file_id = up.file_id
    WHERE f.parent_id IS NOT NULL ORDER BY up.depth DESC`;
  return rows.map((row) => row.name).join(" › ");
});
const counts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [files] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files`;
  const [changes] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_file_changes`;
  return { files: files!.n, changes: changes!.n };
});
/** Every Docs row and version, as one string. The move may only mark a version as owners only. */
const docsStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* sql`SELECT * FROM avalon_docs ORDER BY record_id`;
  const versions = yield* sql`SELECT * FROM avalon_doc_versions ORDER BY record_id, version`;
  return JSON.stringify([records, versions.map((row) => ({ ...row, owner_only: 0 }))]);
});
describe("The one-time move", () => {
  flowTest("gives every doc one Files item in its home, and a second run changes nothing", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const store = yield* docsStore;
      assert.strictEqual(yield* files.syncDocs(orgId), 0);
      const sql = yield* SqlClient.SqlClient;
      const perDoc = yield* sql<{ key: string; n: number; latest: number; held: number }>`SELECT
          r.key, COUNT(f.file_id) AS n, MAX(f.doc_version) AS held,
          (SELECT MAX(v.version) FROM avalon_doc_versions v WHERE v.org_id = r.org_id
            AND v.record_id = r.record_id) AS latest
        FROM avalon_docs r LEFT JOIN avalon_files f ON f.org_id = r.org_id AND f.record_id = r.record_id
        WHERE r.org_id = ${orgId} GROUP BY r.key ORDER BY r.key`;
      for (const doc of perDoc)
        if (doc.key === "D-12") assert.strictEqual(doc.n, 0, "an agent's character stays out");
        else {
          assert.strictEqual(doc.n, 1, doc.key);
          assert.strictEqual(doc.held, doc.latest, doc.key);
        }
      assert.strictEqual(yield* folderOf("D-1"), "Company");
      assert.strictEqual(yield* folderOf("D-2"), "Unfiled");
      assert.strictEqual(yield* folderOf("D-3"), "Clients › Harbourline");
      assert.strictEqual(yield* folderOf("D-4"), "Clients › Harbourline › Harbour refit");
      assert.strictEqual(yield* folderOf("D-14"), "Clients › Quay lights");
      assert.match(yield* folderOf("D-8"), /^Money › Invoices › \d{4}-\d{2}$/);
      assert.strictEqual(yield* folderOf("D-9"), "From mail");
      assert.isNotNull((yield* itemOf("D-11")).trashedAt, "a deleted doc lands in Trash");
      assert.strictEqual(yield* docsStore, store, "the move changes no Docs row or version");

      const once = yield* counts;
      assert.strictEqual(yield* files.syncDocs(orgId), 0);
      yield* files.sweep(orgId);
      assert.deepStrictEqual(yield* counts, once);
      assert.strictEqual(yield* docsStore, store);
    }),
  );

  flowTest(
    "files a doc refiled while Files was off in its new home, once, when its readers are the same",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const sql = yield* SqlClient.SqlClient;
        // Refiled the way a host with Files off left it: the doc moved, its file never told.
        yield* sql`UPDATE avalon_docs SET project_id = 'projects:1', party_id = 'clients:1'
        WHERE org_id = ${orgId} AND key = 'D-14'`;
        assert.strictEqual(yield* folderOf("D-14"), "Clients › Quay lights");
        // Both projects open to the same people, so it goes to its new home.
        yield* files.syncDocs(orgId);
        assert.strictEqual(yield* folderOf("D-14"), "Clients › Harbourline › Harbour refit");
        const once = yield* counts;
        yield* files.syncDocs(orgId);
        assert.deepStrictEqual(yield* counts, once);
      }),
  );

  flowTest("follows a refile at once, and never lets more people in than before", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const ref = (k: string) => ({ key: k });
      yield* Docs.fileByHand(orgId, rhea, ref("D-2"), { _tag: "company" });
      assert.strictEqual(yield* folderOf("D-2"), "Company");
      assert.isNull((yield* itemOf("D-2")).audience, "as its folder");
      // From its project to the company would let in everyone with Files: kept to the owners.
      yield* Docs.fileByHand(orgId, rhea, ref("D-4"), { _tag: "company" });
      assert.strictEqual(yield* folderOf("D-4"), "Company");
      assert.strictEqual((yield* itemOf("D-4")).audience, "owners");
      assert.strictEqual(
        (yield* failure(OwnerDocs.get(asPerson(people.lead), { orgId, key: key("D-4") }))).reason,
        "not_found",
      );
      assert.strictEqual(yield* files.syncDocs(orgId), 0);
    }),
  );
});

describe("A doc's write files it before it returns", () => {
  flowTest(
    "a refile, a delete and a private label in Docs reach Files with no one reading first",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const sql = yield* SqlClient.SqlClient;
        const nora = asPerson(people.memberNoClients);
        const writer = {
          actor: { _tag: "person" as const, personId: rhea },
          via: "owner" as const,
          askedBy: rhea,
        };
        const handbook = (yield* itemOf("D-1")).fileId;
        assert.strictEqual((yield* OwnerDocs.get(nora, { orgId, key: key("D-1") })).key, "D-1");
        yield* files.get(orgId, agentOn("memberNoClients"), { id: handbook });
        // To a client labelled the owners': her doc page, her Files and her turns lose it at once.
        yield* keepRecord(orgId, "clients:1");
        yield* Docs.move(orgId, writer, { key: "D-1" }, { partyId: "clients:1" });
        assert.strictEqual(yield* folderOf("D-1"), "Clients › Harbourline");
        assert.strictEqual(
          (yield* failure(OwnerDocs.get(nora, { orgId, key: key("D-1") }))).reason,
          "not_found",
        );
        for (const actor of [tap(people.memberNoClients), agentOn("memberNoClients")])
          assert.strictEqual(
            (yield* failure(files.get(orgId, actor, { id: handbook }))).reason,
            "not_found",
          );
        // Filed by hand from its project into Company: kept to the owners there, at once.
        yield* Docs.fileByHand(orgId, rhea, { key: "D-4" }, { _tag: "company" });
        assert.strictEqual((yield* itemOf("D-4")).audience, "owners");
        assert.strictEqual(
          (yield* failure(OwnerDocs.get(asPerson(people.lead), { orgId, key: key("D-4") }))).reason,
          "not_found",
        );
        // Deleted by hand: in Trash before anyone looks, for a teammate's turn too.
        const notes = (yield* itemOf("D-2")).fileId;
        yield* Docs.deleteByHand(orgId, rhea, { key: "D-2" }, true);
        assert.isNotNull((yield* itemOf("D-2")).trashedAt);
        assert.isDefined((yield* files.get(orgId, agentOn("member"), { id: notes })).item.trashed);
        // Labelled private to the owners: no teammate reads it, in Docs or Files.
        yield* Docs.move(orgId, writer, { key: "D-3" }, { sensitive: true });
        const brief = (yield* itemOf("D-3")).fileId;
        assert.strictEqual(
          (yield* failure(OwnerDocs.get(asPerson(people.member), { orgId, key: key("D-3") })))
            .reason,
          "not_found",
        );
        assert.strictEqual(
          (yield* failure(files.get(orgId, tap(people.member), { id: brief }))).reason,
          "not_found",
        );
        const [behind] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files f
        JOIN avalon_docs r ON r.org_id = f.org_id AND r.record_id = f.record_id
        WHERE f.org_id = ${orgId} AND (f.trashed_at IS NOT NULL) <> (r.state = 'dropped')`;
        assert.strictEqual(behind!.n, 0);
        assert.strictEqual(yield* files.syncDocs(orgId), 0);
      }),
  );

  flowTest(
    "marking a doc private advances Files' live stream for owners and affected teammates without leaking private-only edits",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const ownerEvents = yield* Stream.toQueue(files.changes(orgId, owner), {
          capacity: "unbounded",
        });
        const memberEvents = yield* Stream.toQueue(files.changes(orgId, tap(people.member)), {
          capacity: "unbounded",
        });
        assert.deepStrictEqual(yield* Queue.take(ownerEvents), { _tag: "changed", rev: 0 });
        assert.deepStrictEqual(yield* Queue.take(memberEvents), { _tag: "changed", rev: 0 });

        // Marking a team-visible doc private updates both owners and teammates who lost sight of it.
        yield* OwnerDocs.label(asPerson(rhea), { orgId, key: key("D-1"), sensitive: true });
        yield* Effect.yieldNow;
        yield* TestClock.adjust("250 millis");
        assert.deepStrictEqual(yield* Queue.take(ownerEvents), { _tag: "changed", rev: 1 });
        assert.deepStrictEqual(yield* Queue.take(memberEvents), { _tag: "changed", rev: 1 });

        // Changing a doc that was already private notifies owners only, never teammates.
        yield* Docs.move(
          orgId,
          { actor: { _tag: "person", personId: rhea }, via: "owner", askedBy: rhea },
          { key: "D-13" },
          { kind: "notes" },
        );
        yield* Effect.yieldNow;
        yield* TestClock.adjust("250 millis");
        assert.deepStrictEqual(yield* Queue.take(ownerEvents), { _tag: "changed", rev: 2 });
        yield* Effect.yieldNow;
        assert.strictEqual(yield* Queue.size(memberEvents), 0);
      }),
  );

  flowTest(
    "a doc changed in Files is the person's own change, in their batch, which Undo reverses",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const sql = yield* SqlClient.SqlClient;
        const [{ mark }] = (yield* sql<{ mark: number }>`SELECT COALESCE(MAX(seq), 0) AS mark
        FROM avalon_file_changes`) as [{ mark: number }];
        const changesIn = (batchId: string) =>
          sql<{ actorKind: string; actorId: string | null; batchId: string }>`SELECT
            actor_kind AS "actorKind", actor_id AS "actorId", batch_id AS "batchId"
          FROM avalon_file_changes WHERE org_id = ${orgId} AND seq > ${mark}
            AND (batch_id = ${batchId} OR source_key IN ('doc:' || (SELECT record_id FROM avalon_docs
              WHERE org_id = ${orgId} AND key = 'D-1'), 'doc:' || (SELECT record_id FROM avalon_docs
              WHERE org_id = ${orgId} AND key = 'D-4')))
            AND undone_in IS NULL`;
        const theirs = Effect.fn("test.theirs")(function* (personId: string, batchId: string) {
          const rows = yield* changesIn(batchId);
          assert.isNotEmpty(rows);
          for (const row of rows)
            assert.deepStrictEqual(
              [row.actorKind, row.actorId, row.batchId],
              ["person", personId, batchId],
            );
        });
        const renamed = yield* DocItems.rename(
          orgId,
          owner,
          (yield* itemOf("D-1")).fileId,
          "Staff handbook.md",
        );
        if (renamed._tag !== "changed") return assert.fail("renamed");
        yield* theirs(rhea, renamed.batchId);
        yield* DocItems.undo(orgId, owner, renamed.batchId);
        assert.strictEqual((yield* itemOf("D-1")).name, "Company handbook.md");

        const d4 = (yield* itemOf("D-4")).fileId;
        const lead = tap(people.lead);
        const trashed = yield* DocItems.trash(orgId, lead, [d4]);
        if (trashed._tag !== "changed") return assert.fail("trashed");
        const trashRows = yield* sql<{ actorKind: string; actorId: string; batchId: string }>`SELECT
          actor_kind AS "actorKind", actor_id AS "actorId", batch_id AS "batchId"
        FROM avalon_file_changes WHERE org_id = ${orgId} AND file_id = ${d4} AND op = 'trash'`;
        assert.deepStrictEqual(
          trashRows.map((row) => [row.actorKind, row.actorId, row.batchId]),
          [["person", people.lead, trashed.batchId]],
        );
        yield* DocItems.undo(orgId, lead, trashed.batchId);
        assert.isNull((yield* itemOf("D-4")).trashedAt);

        yield* DocItems.trash(orgId, lead, [d4]);
        const restored = yield* DocItems.restore(orgId, lead, [d4]);
        if (restored._tag !== "changed") return assert.fail("restored");
        const restoreRows = yield* sql<{ actorKind: string; actorId: string }>`SELECT
          actor_kind AS "actorKind", actor_id AS "actorId" FROM avalon_file_changes
        WHERE org_id = ${orgId} AND batch_id = ${restored.batchId}`;
        assert.deepStrictEqual(
          restoreRows.map((row) => [row.actorKind, row.actorId]),
          [["person", people.lead]],
        );
        // Nothing Avalon filed on its own took a part of these changes from them.
        const system = yield* sql`SELECT 1 FROM avalon_file_changes
        WHERE org_id = ${orgId} AND seq > ${mark} AND file_id = ${d4} AND actor_kind = 'system'`;
        assert.isEmpty(system);
        yield* DocItems.undo(orgId, lead, restored.batchId);
        assert.isNotNull((yield* itemOf("D-4")).trashedAt);
      }),
  );
});

describe("A written doc's versions through Files", () => {
  flowTest(
    "a project's lead edits, reads its history and restores; once kept to the owners, none can",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const lead = asPerson(people.lead);
        const doc = yield* OwnerDocs.get(lead, { orgId, key: key("D-4") });
        const section = doc.outline[0]!;
        yield* OwnerDocs.editSection(lead, {
          orgId,
          key: key("D-4"),
          section: section.id,
          hash: section.hash,
          text: "# project doc\n\nMeasured twice.\n",
          clientRequestId: "edit-1" as never,
        });
        assert.strictEqual((yield* itemOf("D-4")).docVersion, 2);
        const read = yield* files.bytesFor(orgId, tap(people.lead), (yield* itemOf("D-4")).fileId);
        assert.include(
          read === undefined ? "" : "data" in read ? new TextDecoder().decode(read.data) : "",
          "Measured twice.",
        );
        const history = yield* OwnerDocs.history(lead, { orgId, key: key("D-4") });
        assert.deepStrictEqual(
          history.versions.map((one) => one.version),
          [2, 1],
        );
        const restored = yield* OwnerDocs.restore(lead, {
          orgId,
          key: key("D-4"),
          version: 1 as never,
          latest: 2 as never,
        });
        assert.strictEqual(restored.version.version, 3);
        assert.strictEqual((yield* itemOf("D-4")).docVersion, 3);
        const back = yield* files.bytesFor(orgId, tap(people.lead), (yield* itemOf("D-4")).fileId);
        assert.notInclude(
          back === undefined || !("data" in back)
            ? "Measured twice."
            : new TextDecoder().decode(back.data),
          "Measured twice.",
        );
        // Everyone reads a project's doc now, Nora too, until the owner keeps it to the owners.
        const nora = asPerson(people.memberNoClients);
        assert.strictEqual((yield* OwnerDocs.get(nora, { orgId, key: key("D-4") })).key, "D-4");
        yield* files.label(orgId, owner, (yield* itemOf("D-4")).fileId, "owners");
        for (const who of [nora, lead]) {
          assert.strictEqual(
            (yield* failure(OwnerDocs.get(who, { orgId, key: key("D-4") }))).reason,
            "not_found",
          );
          assert.strictEqual(
            (yield* failure(OwnerDocs.history(who, { orgId, key: key("D-4") }))).reason,
            "not_found",
          );
        }
      }),
  );
});

describe("A doc renamed, moved, deleted and brought back in Files", () => {
  flowTest("changes the doc itself, by its own rule, and Undo reverses it", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const sql = yield* SqlClient.SqlClient;
      const titleOf = Effect.fn("test.title")(function* (k: string) {
        const [row] = yield* sql<{ title: string; state: string; partyId: string | null }>`SELECT
            title, state, party_id AS "partyId" FROM avalon_docs WHERE org_id = ${orgId} AND key = ${k}`;
        return row!;
      });

      const renamed = yield* DocItems.rename(
        orgId,
        owner,
        (yield* itemOf("D-1")).fileId,
        "Staff handbook.md",
      );
      assert.strictEqual((yield* titleOf("D-1")).title, "Staff handbook");
      assert.strictEqual((yield* itemOf("D-1")).name, "Staff handbook.md");
      assert.strictEqual((yield* itemOf("D-1")).docVersion, 2, "a rename is a version");
      if (renamed._tag !== "changed") return assert.fail("renamed");
      yield* DocItems.undo(orgId, owner, renamed.batchId);
      assert.strictEqual((yield* titleOf("D-1")).title, "Company handbook");
      assert.strictEqual((yield* itemOf("D-1")).name, "Company handbook.md");

      const d4 = (yield* itemOf("D-4")).fileId;
      // Off the project, a teammate deletes none of its docs; anyone on it does, lead or not.
      const refused = yield* failure(DocItems.trash(orgId, tap(people.teammate), [d4]));
      assert.strictEqual(refused.reason, "not_allowed");
      assert.strictEqual((yield* titleOf("D-4")).state, "open");
      assert.isNull((yield* itemOf("D-4")).trashedAt);
      // A quote filed there is the owner level's, even to someone on the project who sees Money.
      const [kind] = yield* sql<{ category: string | null }>`SELECT category FROM avalon_docs
        WHERE org_id = ${orgId} AND key = 'D-4'`;
      const quote = (category: string | null, money: number) =>
        sql`UPDATE avalon_docs SET category = ${category} WHERE org_id = ${orgId} AND key = 'D-4'`.pipe(
          Effect.andThen(
            sql`UPDATE avalon_people SET sees_money = ${money} WHERE person_id = ${people.member}`,
          ),
          Effect.andThen(scopesNamed(orgId)),
        );
      yield* quote("quote", 1);
      assert.strictEqual(
        (yield* failure(DocItems.trash(orgId, tap(people.member), [d4]))).reason,
        "not_allowed",
      );
      yield* quote(kind?.category ?? null, 0);
      const byMember = yield* DocItems.trash(orgId, tap(people.member), [d4]);
      assert.strictEqual((yield* titleOf("D-4")).state, "dropped");
      if (byMember._tag !== "changed") return assert.fail("trashed by a member");
      yield* DocItems.undo(orgId, tap(people.member), byMember.batchId);
      assert.strictEqual((yield* titleOf("D-4")).state, "open");
      const trashed = yield* DocItems.trash(orgId, tap(people.lead), [d4]);
      assert.strictEqual((yield* titleOf("D-4")).state, "dropped");
      assert.isNotNull((yield* itemOf("D-4")).trashedAt);
      assert.strictEqual((yield* itemOf("D-4")).trashedBy, people.lead);
      if (trashed._tag !== "changed") return assert.fail("trashed");
      yield* DocItems.undo(orgId, tap(people.lead), trashed.batchId);
      assert.strictEqual((yield* titleOf("D-4")).state, "open");
      assert.isNull((yield* itemOf("D-4")).trashedAt);
      yield* DocItems.trash(orgId, owner, [d4]);
      yield* DocItems.restore(orgId, owner, [d4]);
      assert.strictEqual((yield* titleOf("D-4")).state, "open");
      assert.strictEqual(yield* folderOf("D-4"), "Clients › Harbourline › Harbour refit");

      const [harbourline] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'client:clients:1'`;
      const moved = yield* DocItems.move(
        orgId,
        owner,
        [(yield* itemOf("D-2")).fileId],
        harbourline!.id,
      );
      assert.strictEqual((yield* titleOf("D-2")).partyId, "clients:1");
      assert.strictEqual(yield* folderOf("D-2"), "Clients › Harbourline");
      if (moved._tag !== "changed") return assert.fail("moved");
      // Back to Unfiled lets in more people than the client's folder did: asked first, then done.
      const asked = yield* DocItems.undo(orgId, owner, moved.batchId);
      if (asked._tag !== "wider") return assert.fail("asked");
      assert.strictEqual(
        (yield* titleOf("D-2")).partyId,
        "clients:1",
        "nothing changes before the answer",
      );
      yield* DocItems.undo(orgId, owner, moved.batchId, asked.planId);
      assert.isNull((yield* titleOf("D-2")).partyId);
      assert.strictEqual(yield* folderOf("D-2"), "Unfiled");

      const [company] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'company'`;
      const invoice = yield* failure(
        DocItems.move(orgId, owner, [(yield* itemOf("D-8")).fileId], company!.id),
      );
      assert.strictEqual(invoice.reason, "invalid_state");
      const both = yield* failure(
        DocItems.trash(orgId, owner, [
          (yield* itemOf("D-1")).fileId,
          (yield* itemOf("D-2")).fileId,
        ]),
      );
      assert.include(both.message, "on its own");
      // Its people file their project's docs, and nothing past it.
      const lead = yield* failure(
        DocItems.move(orgId, tap(people.lead), [(yield* itemOf("D-4")).fileId], company!.id),
      );
      assert.strictEqual(lead.reason, "not_allowed");
      assert.strictEqual(yield* folderOf("D-4"), "Clients › Harbourline › Harbour refit");
    }),
  );

  flowTest(
    "a folder on its way into Trash says where its docs went, and Restore puts them back",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const sql = yield* SqlClient.SqlClient;
        const [company] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'company'`;
        const made = yield* files.makeFolder(orgId, owner, company!.id, "Policies");
        if (made._tag !== "changed") return assert.fail("made a folder");
        const folder = made.items[0]!.id;
        const doc = (yield* itemOf("D-1")).fileId;
        yield* DocItems.move(orgId, owner, [doc], folder);
        assert.strictEqual(yield* folderOf("D-1"), "Company › Policies");
        // An agent's restore brings back the folder alone: its tool can't say what else moved.
        yield* DocItems.trash(orgId, owner, [folder]);
        yield* DocItems.restore(orgId, agentOn("coOwner"), [folder]);
        assert.strictEqual(yield* folderOf("D-1"), "Company");
        yield* DocItems.move(orgId, owner, [doc], folder);

        const trashed: AvalonFilesChangeResult = yield* DocItems.trash(orgId, owner, [folder]);
        assert.deepStrictEqual(trashed._tag === "changed" ? trashed.placed : undefined, [
          { id: doc, folder: { id: company!.id, name: "Company" }, elsewhere: true },
        ]);
        assert.strictEqual(yield* folderOf("D-1"), "Company");
        const restored = yield* DocItems.restore(orgId, owner, [folder]);
        assert.strictEqual(yield* folderOf("D-1"), "Company › Policies");
        // Undo of that restore takes the doc out again before its folder goes.
        if (restored._tag !== "changed") return assert.fail("restored");
        yield* DocItems.undo(orgId, owner, restored.batchId);
        assert.strictEqual(yield* folderOf("D-1"), "Company");
        assert.isNull((yield* itemOf("D-1")).trashedAt);

        // Moved on by a person since, it stays where they put it.
        const [unfiled] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'unfiled'`;
        const moved = yield* DocItems.move(orgId, owner, [doc], unfiled!.id);
        if (moved._tag === "wider")
          yield* DocItems.move(orgId, owner, [doc], unfiled!.id, "widen", moved.planId);
        yield* DocItems.restore(orgId, owner, [folder]);
        assert.strictEqual(yield* folderOf("D-1"), "Unfiled");
      }),
  );
  flowTest("a doc in Trash takes no change by hand, and says when it is gone from there", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const people = asPerson(rhea);
      const ref = { orgId, key: key("D-4") };
      const open = yield* OwnerDocs.get(people, ref);
      assert.isTrue(open.editable);
      const edit = (text: string, id: string) =>
        OwnerDocs.editSection(people, {
          ...ref,
          section: open.outline[0]!.id,
          hash: open.outline[0]!.hash,
          text,
          clientRequestId: id as never,
        });
      yield* edit("# project doc\n\nMeasured twice.\n", "edit-1");
      yield* DocItems.trash(orgId, owner, [(yield* itemOf("D-4")).fileId]);
      const inTrash = yield* OwnerDocs.get(people, ref);
      assert.deepStrictEqual([inTrash.editable, inTrash.purged], [undefined, undefined]);
      // The save whose answer was lost still gets it; a new one changes nothing.
      yield* edit("# project doc\n\nMeasured twice.\n", "edit-1");
      for (const change of [
        edit("# project doc\n\nMeasured again.\n", "edit-2"),
        OwnerDocs.restore(people, { ...ref, version: 1 as never, latest: 2 as never }),
      ])
        assert.include((yield* failure(change)).message, "This doc is deleted");
      assert.strictEqual((yield* OwnerDocs.get(people, ref)).latest.version, 2);

      const trash = yield* files.list(orgId, owner, { view: "trash" });
      yield* files.emptyTrash(orgId, owner, trash.items.length, trash.trashRevision);
      assert.isTrue((yield* OwnerDocs.get(people, ref)).purged);
    }),
  );
  flowTest("only its maker or an owner undoes a rename, of a doc or a plain folder", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const d4 = yield* itemOf("D-4");
      const sql = yield* SqlClient.SqlClient;
      const [home] = yield* sql<{ fileId: string }>`SELECT parent_id AS "fileId" FROM avalon_files
        WHERE org_id = ${orgId} AND file_id = ${d4.fileId}`;
      const made = yield* files.makeFolder(orgId, tap(people.member), home!.fileId, "Drafts");
      if (made._tag !== "changed") return assert.fail("made a folder");
      const nameOf = (id: string) =>
        files.get(orgId, owner, { id }).pipe(Effect.map((f) => f.item.name));
      for (const id of [d4.fileId, made.items[0]!.id]) {
        const before = yield* nameOf(id);
        const renamed = yield* DocItems.rename(orgId, tap(people.member), id, "Clean name.md");
        if (renamed._tag !== "changed") return assert.fail("renamed");
        const undo = (person: AvalonPersonId) => DocItems.undo(orgId, tap(person), renamed.batchId);
        assert.strictEqual((yield* failure(undo(people.lead))).reason, "not_found");
        assert.strictEqual(yield* nameOf(id), "Clean name.md");
        yield* undo(people.member);
        assert.strictEqual(yield* nameOf(id), before);
      }
    }),
  );

  flowTest("renames a generated file doc in Files and Undo puts back its old name", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const before = yield* OwnerDocs.get(asPerson(rhea), { orgId, key: key("D-8") });
      const beforeFile = before.version.file!;
      const fileId = (yield* itemOf("D-8")).fileId;

      // A teammate who can see the invoice PDF (Files + Money on) still cannot rename it.
      const teammateRefused = yield* failure(
        DocItems.rename(orgId, tap(people.teammate), fileId, "Denied.pdf"),
      );
      assert.strictEqual(teammateRefused.reason, "not_allowed");

      const renamed = yield* DocItems.rename(orgId, owner, fileId, "April-invoice.pdf");
      if (renamed._tag !== "changed") return assert.fail("renamed");
      assert.strictEqual((yield* itemOf("D-8")).name, "April-invoice.pdf");
      assert.strictEqual((yield* itemOf("D-8")).docVersion, 2);
      const after = yield* OwnerDocs.get(asPerson(rhea), { orgId, key: key("D-8") });
      assert.strictEqual(after.title, "April-invoice.pdf");
      assert.strictEqual(after.version.file?.name, "April-invoice.pdf");
      assert.strictEqual(after.version.file?.sha256, beforeFile.sha256);
      assert.strictEqual(after.version.file?.attachmentId, beforeFile.attachmentId);

      yield* DocItems.undo(orgId, owner, renamed.batchId);
      assert.strictEqual((yield* itemOf("D-8")).name, beforeFile.name);
      const undone = yield* OwnerDocs.get(asPerson(rhea), { orgId, key: key("D-8") });
      assert.strictEqual(undone.version.file?.name, beforeFile.name);
    }),
  );

  flowTest(
    "tells teammates which doc actions are allowed and lets an owner undo a doc's own owners-only file label",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);

        // Item 1: teammate on Company/Unfiled docs gets can={rename:false,move:false,trash:false};
        // project lead on their own project doc has all three allowed (can omitted).
        const d1 = (yield* itemOf("D-1")).fileId;
        const d2 = (yield* itemOf("D-2")).fileId;
        const d4 = (yield* itemOf("D-4")).fileId;
        const memberD1 = yield* files.get(orgId, tap(people.member), { id: d1 });
        assert.deepStrictEqual(memberD1.item.doc?.can, {
          rename: false,
          move: false,
          trash: false,
        });
        const memberD2 = yield* files.get(orgId, tap(people.member), { id: d2 });
        assert.deepStrictEqual(memberD2.item.doc?.can, {
          rename: false,
          move: false,
          trash: false,
        });
        const leadD4 = yield* files.get(orgId, tap(people.lead), { id: d4 });
        assert.isUndefined(leadD4.item.doc?.can);
        const ownerD1 = yield* files.get(orgId, owner, { id: d1 });
        assert.isUndefined(ownerD1.item.doc?.can);

        // Item 3: moving D-4 into Company keeps it to owners via avalon_files.audience = 'owners'.
        yield* Docs.fileByHand(orgId, rhea, { key: "D-4" }, { _tag: "company" });
        assert.strictEqual((yield* itemOf("D-4")).audience, "owners");
        assert.strictEqual(
          (yield* failure(OwnerDocs.get(asPerson(people.member), { orgId, key: key("D-4") })))
            .reason,
          "not_found",
        );

        // Owner sees it as private (NOT sensitiveInherited) so "Mark as not private" is offered.
        const keptDoc = yield* OwnerDocs.get(asPerson(rhea), { orgId, key: key("D-4") });
        assert.isTrue(keptDoc.sensitive);
        assert.isUndefined(keptDoc.sensitiveInherited);
        const keptFile = yield* files.get(orgId, owner, { id: d4 });
        assert.strictEqual(keptFile.item.audience, "owners");
        assert.isTrue(keptFile.item.narrower);

        // Owner tapping "Mark as not private" clears avalon_files.audience so teammates can read it.
        const unlabelled = yield* onPage((asked, own) =>
          OwnerDocs.label(
            asPerson(rhea),
            { orgId, key: key("D-4"), sensitive: false, ...asked },
            own,
          ),
        );
        assert.isFalse(unlabelled.sensitive);
        assert.isUndefined(unlabelled.sensitiveInherited);
        assert.isNull((yield* itemOf("D-4")).audience);
        assert.strictEqual(
          (yield* OwnerDocs.get(asPerson(people.member), { orgId, key: key("D-4") })).key,
          "D-4",
        );

        // A doc under a sensitive client still stays sensitiveInherited (not undoable from the doc).
        yield* keepRecord(orgId, "clients:1");
        const inheritedDoc = yield* OwnerDocs.get(asPerson(rhea), { orgId, key: key("D-3") });
        assert.isTrue(inheritedDoc.sensitiveInherited);
      }),
  );

  flowTest(
    "Files handover lets a holder organise visible company docs, set audiences, empty visible trash and label, without opening owners-only or money docs",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const sql = yield* SqlClient.SqlClient;
        const member = tap(people.member);
        const d1 = (yield* itemOf("D-1")).fileId;
        const d8 = (yield* itemOf("D-8")).fileId;
        const top = yield* files.list(orgId, owner, {});
        const companyId = top.items.find((one) => one.role === "company")!.id;
        const unfiledId = top.items.find((one) => one.role === "unfiled")!.id;
        const moneyId = top.items.find((one) => one.role === "money")!.id;

        // Plain teammate without Files handover is refused.
        assert.strictEqual(
          (yield* failure(DocItems.rename(orgId, member, d1, "Team handbook.md"))).reason,
          "not_allowed",
        );
        assert.strictEqual((yield* failure(files.check(orgId, member))).reason, "not_allowed");
        assert.strictEqual(
          (yield* failure(
            OwnerDocs.label(asPerson(people.member), { orgId, key: key("D-1"), sensitive: true }),
          )).reason,
          "not_allowed",
        );
        // Give the teammate the Files handover.
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, ${people.member}, 'files', ${rhea}, 0)`;

        // doc.can comes back for visible docs; holder can rename, move, trash and restore D-1.
        const holderD1 = yield* files.get(orgId, member, { id: d1 });
        assert.isUndefined(holderD1.item.doc?.can);
        const renamed = yield* DocItems.rename(orgId, member, d1, "Team handbook.md");
        assert.strictEqual(renamed._tag, "changed");
        assert.strictEqual((yield* itemOf("D-1")).name, "Team handbook.md");
        const moved = yield* DocItems.move(orgId, member, [d1], unfiledId);
        assert.strictEqual(moved._tag, "changed");
        assert.strictEqual(yield* folderOf("D-1"), "Unfiled");
        const trashed = yield* DocItems.trash(orgId, member, [d1]);
        assert.strictEqual(trashed._tag, "changed");
        assert.isNotNull((yield* itemOf("D-1")).trashedAt);
        const restored = yield* DocItems.restore(orgId, member, [d1]);
        assert.strictEqual(restored._tag, "changed");
        assert.isNull((yield* itemOf("D-1")).trashedAt);

        // Holder can set folder audience, run check, and empty visible Trash without purging hidden owners-only items.
        const sub = yield* files.makeFolder(orgId, member, companyId, "Guides");
        if (sub._tag !== "changed") return assert.fail("sub");
        const folderId = sub.items[0]!.id;
        const narrowed = yield* files.setAudience(orgId, member, folderId, "owners");
        assert.strictEqual(narrowed._tag, "changed");
        // Now that the folder is owners-only, the holder cannot read it anymore (sight unchanged).
        assert.strictEqual(
          (yield* failure(files.get(orgId, member, { id: folderId }))).reason,
          "not_found",
        );
        // Owners-only Money folder, Money doc D-8 and owner-private D-13 remain unreadable.
        assert.strictEqual(
          (yield* failure(files.list(orgId, member, { folderId: moneyId }))).reason,
          "not_found",
        );
        assert.strictEqual(
          (yield* failure(files.get(orgId, member, { id: d8 }))).reason,
          "not_found",
        );
        assert.strictEqual(
          (yield* failure(
            OwnerDocs.label(asPerson(people.member), { orgId, key: key("D-8"), sensitive: false }),
          )).reason,
          "not_found",
        );
        assert.strictEqual(
          (yield* failure(
            OwnerDocs.label(asPerson(people.member), { orgId, key: key("D-13"), sensitive: false }),
          )).reason,
          "not_found",
        );

        // Holder can label a visible doc private and unmark it again; owner still can too.
        const priv = yield* OwnerDocs.label(asPerson(people.member), {
          orgId,
          key: key("D-1"),
          sensitive: true,
        });
        assert.isTrue(priv.sensitive);
        const pub = yield* onPage((asked, own) =>
          OwnerDocs.label(
            asPerson(people.member),
            { orgId, key: key("D-1"), sensitive: false, ...asked },
            own,
          ),
        );
        assert.isFalse(pub.sensitive);

        // Document templates and starting What we sell stay owner-level, even for a Files holder.
        assert.strictEqual(
          (yield* failure(OwnerDocs.startWhatWeSell(asPerson(people.member), { orgId }))).reason,
          "not_allowed",
        );

        // Check runs for the holder and only reports visible files.
        const checked = yield* files.check(orgId, member);
        assert.isString(checked.checkedAt);

        // Empty trash removes a visible trashed folder while keeping a hidden owners-only file inside it.
        const box = yield* files.makeFolder(orgId, owner, companyId, "Archive box");
        if (box._tag !== "changed") return assert.fail("box");
        const boxId = box.items[0]!.id;
        const secret = yield* files.makeFolder(orgId, owner, boxId, "Owners secret");
        if (secret._tag !== "changed") return assert.fail("secret");
        const secretId = secret.items[0]!.id;
        yield* files.setAudience(orgId, owner, secretId, "owners");
        yield* files.trash(orgId, owner, [boxId]);
        const holderTrash = yield* files.list(orgId, member, { view: "trash" });
        assert.isDefined(holderTrash.trashRevision);
        yield* files.emptyTrash(orgId, member, holderTrash.items.length, holderTrash.trashRevision);
        // Owner still has the owners-only folder in Trash!
        const ownerTrash = yield* files.list(orgId, owner, { view: "trash" });
        assert.isTrue(ownerTrash.items.some((one) => one.id === secretId));
      }),
  );
});

describe("Agents read and write docs by Files' rule", () => {
  flowTest("a turn reads a doc only when every person behind it opens it in Files", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const docRow = (doc: string, ...ids: ReadonlyArray<AvalonPersonId>) =>
        Docs.docRow(orgId, { key: doc }, viewerOfPeople(ids));
      assert.strictEqual((yield* docRow("D-4", people.lead)).key, "D-4");
      // Nora's own draft: hers, never the lead's, nor a turn the lead is behind with her.
      assert.strictEqual((yield* docRow("D-5", people.memberNoClients)).key, "D-5");
      assert.strictEqual((yield* failure(docRow("D-5", people.lead))).reason, "not_found");
      assert.strictEqual(
        (yield* failure(docRow("D-5", people.memberNoClients, people.lead))).reason,
        "not_found",
      );
      const d4 = (yield* itemOf("D-4")).fileId;
      const read = yield* files.readForAgent(orgId, agentOn("lead"), { id: d4 }, 0);
      assert.include(JSON.stringify(read), "project doc");
      assert.isUndefined(read.sensitive);
      const privateDoc = yield* files.readForAgent(
        orgId,
        agentOn("owner"),
        { id: (yield* itemOf("D-13")).fileId },
        0,
      );
      assert.isTrue(privateDoc.sensitive);

      assert.strictEqual(
        (yield* failure(
          files.readForAgent(orgId, agentOn("lead"), { id: (yield* itemOf("D-5")).fileId }, 0),
        )).reason,
        "not_found",
      );

      // An agent's rewrite for the lead's turn lands in Files as the doc's new version.
      yield* Docs.rewrite(
        orgId,
        {
          actor: { _tag: "agent", agentId: "finance" as never },
          via: "lead",
          askedBy: people.lead,
          view: { people: [people.lead], askers: [people.lead] },
        },
        {},
        { key: "D-4" },
        {
          baseVersion: 1,
          body: "# project doc\n\nSlipway booked.\n",
          summary: "Booked",
          originKey: "test:agent",
        },
      );
      const again = yield* files.readForAgent(orgId, agentOn("lead"), { id: d4 }, 0);
      assert.include(JSON.stringify(again), "Slipway booked.");
    }),
  );
});

describe("Docs' own calls Files replaces", () => {
  flowTest("are not served at all", () =>
    Effect.gen(function* () {
      const group = yield* servedWsRpcGroup;
      const tags = new Set<string>(AvalonRpcs.map((rpc) => rpc._tag));
      for (const gone of [
        "avalon.docs.list",
        "avalon.docs.file",
        "avalon.docs.delete",
        "avalon.docs.subscribe",
      ]) {
        assert.isFalse(tags.has(gone), gone);
        assert.isFalse(group.requests.has(gone), gone);
      }
      for (const kept of [
        "avalon.docs.get",
        "avalon.docs.history",
        "avalon.docs.restore",
        "avalon.files.move",
      ])
        assert.isTrue(group.requests.has(kept), kept);
    }),
  );
});
