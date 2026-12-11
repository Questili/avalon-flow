import { assert, describe } from "@effect/vitest";
import { KinRecordKey, KinRpcs, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { servedWsRpcGroup } from "../rpcHandlers.ts";
import * as Docs from "../work/docs.ts";
import * as OwnerDocs from "../work/ownerDocs.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { people } from "./docSeed.testkit.ts";
import { agentOn, flowTest, seedFlow } from "./docFlows.testkit.ts";
import * as DocItems from "./docItems.ts";
import { failure, orgId, rhea } from "./files.testkit.ts";
import { KinFiles } from "./KinFiles.ts";
import type { FilesActor } from "./visibility.ts";

const tap = (personId: KinPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });
const owner = tap(rhea);
const asPerson = (personId: KinPersonId) => [{ _tag: "person" as const, orgId, personId }];
const key = (k: string) => KinRecordKey.make(k);

/** A doc's file as Files holds it once someone opens Files, which catches up with Docs first. */
const itemOf = Effect.fn("test.itemOf")(function* (docKey: string) {
  yield* (yield* KinFiles).list(orgId, owner, {});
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
    FROM kin_files f JOIN kin_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
    WHERE f.org_id = ${orgId} AND r.key = ${docKey}`;
  return row!;
});
/** Where an item sits, as a person reads its path: `Clients › Harbourline`. */
const folderOf = Effect.fn("test.folderOf")(function* (docKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const { fileId } = yield* itemOf(docKey);
  const rows = yield* sql<{ name: string; depth: number }>`WITH RECURSIVE up(file_id, depth) AS (
      SELECT parent_id, 0 FROM kin_files WHERE org_id = ${orgId} AND file_id = ${fileId}
      UNION SELECT k.parent_id, up.depth + 1 FROM kin_files k JOIN up ON k.file_id = up.file_id
        WHERE k.org_id = ${orgId} AND k.parent_id IS NOT NULL
    )
    SELECT f.name, up.depth FROM up JOIN kin_files f ON f.org_id = ${orgId} AND f.file_id = up.file_id
    WHERE f.parent_id IS NOT NULL ORDER BY up.depth DESC`;
  return rows.map((row) => row.name).join(" › ");
});
const counts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [files] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_files`;
  const [changes] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_file_changes`;
  return { files: files!.n, changes: changes!.n };
});
/** Every Docs row and version, as one string: the move must leave them byte for byte. */
const docsStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records =
    yield* sql`SELECT * FROM kin_records WHERE register_id = 'docs' ORDER BY record_id`;
  const versions = yield* sql`SELECT * FROM kin_doc_versions ORDER BY record_id, version`;
  return JSON.stringify([records, versions]);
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
          (SELECT MAX(v.version) FROM kin_doc_versions v WHERE v.org_id = r.org_id
            AND v.record_id = r.record_id) AS latest
        FROM kin_records r LEFT JOIN kin_files f ON f.org_id = r.org_id AND f.record_id = r.record_id
        WHERE r.org_id = ${orgId} AND r.register_id = 'docs' GROUP BY r.key ORDER BY r.key`;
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
        yield* sql`UPDATE kin_records SET project_id = 'p1', party_id = 'c1'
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
      yield* Docs.fileByHand(orgId, rhea, { personId: rhea }, ref("D-2"), { _tag: "company" });
      assert.strictEqual(yield* folderOf("D-2"), "Company");
      assert.isNull((yield* itemOf("D-2")).audience, "as its folder");
      // From its project to the company would let in everyone with Files: kept to the owners.
      yield* Docs.fileByHand(orgId, rhea, { personId: rhea }, ref("D-4"), { _tag: "company" });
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
            title, state, party_id AS "partyId" FROM kin_records WHERE org_id = ${orgId} AND key = ${k}`;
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
      const refused = yield* failure(DocItems.trash(orgId, tap(people.member), [d4]));
      assert.strictEqual(refused.reason, "not_allowed");
      assert.strictEqual((yield* titleOf("D-4")).state, "open");
      assert.isNull((yield* itemOf("D-4")).trashedAt);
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

      const [harbourline] = yield* sql<{ id: string }>`SELECT file_id AS id FROM kin_files
        WHERE org_id = ${orgId} AND role = 'client:c1'`;
      const moved = yield* DocItems.move(
        orgId,
        owner,
        [(yield* itemOf("D-2")).fileId],
        harbourline!.id,
      );
      assert.strictEqual((yield* titleOf("D-2")).partyId, "c1");
      assert.strictEqual(yield* folderOf("D-2"), "Clients › Harbourline");
      if (moved._tag !== "changed") return assert.fail("moved");
      // Back to Unfiled lets in more people than the client's folder did: asked first, then done.
      const asked = yield* DocItems.undo(orgId, owner, moved.batchId);
      if (asked._tag !== "wider") return assert.fail("asked");
      assert.strictEqual(
        (yield* titleOf("D-2")).partyId,
        "c1",
        "nothing changes before the answer",
      );
      yield* DocItems.undo(orgId, owner, moved.batchId, asked.planId);
      assert.isNull((yield* titleOf("D-2")).partyId);
      assert.strictEqual(yield* folderOf("D-2"), "Unfiled");

      const [company] = yield* sql<{ id: string }>`SELECT file_id AS id FROM kin_files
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
      // A lead files their project's docs, and nothing past it.
      const lead = yield* failure(
        DocItems.move(orgId, tap(people.lead), [(yield* itemOf("D-4")).fileId], company!.id),
      );
      assert.strictEqual(lead.reason, "not_allowed");
      assert.strictEqual(yield* folderOf("D-4"), "Clients › Harbourline › Harbour refit");
    }),
  );
});

describe("Agents read and write docs by Files' rule", () => {
  flowTest("a turn reads a doc only when every person behind it opens it in Files", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* files.syncDocs(orgId);
      const docRow = (doc: string, ...ids: ReadonlyArray<KinPersonId>) =>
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
      const tags = new Set<string>(KinRpcs.map((rpc) => rpc._tag));
      for (const gone of [
        "kin.docs.list",
        "kin.docs.file",
        "kin.docs.delete",
        "kin.docs.subscribe",
      ]) {
        assert.isFalse(tags.has(gone), gone);
        assert.isFalse(group.requests.has(gone), gone);
      }
      for (const kept of ["kin.docs.get", "kin.docs.history", "kin.docs.restore", "kin.files.move"])
        assert.isTrue(group.requests.has(kept), kept);
    }),
  );
});
