import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  type DocKey,
  DOC_KEYS,
  docsSeen,
  PERSONAS,
  type Persona,
  people,
  seedCompany,
} from "./docSeed.testkit.ts";
import { filesTest, orgId, setup } from "./files.testkit.ts";
import { viewerOf, visible } from "./visibility.ts";

const test = filesTest();

/** The doc keys a person opens in Files itself: its own tree, by its own rule. */
const inFiles = (persona: Persona) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const items = yield* sql<{ fileId: string; key: DocKey }>`SELECT f.file_id AS "fileId",
        r.key FROM avalon_files f JOIN avalon_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
      WHERE f.org_id = ${orgId}`;
    const viewer = yield* viewerOf(orgId, {
      _tag: "person",
      personId: people[persona],
      ownTap: true,
    });
    const shown = yield* visible(
      orgId,
      viewer,
      items.map((item) => item.fileId),
    );
    return new Set(items.filter((item) => shown.has(item.fileId)).map((item) => item.key));
  });

const sorted = (keys: Iterable<DocKey>) =>
  [...keys].toSorted((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
const keys = (...numbers: ReadonlyArray<number>) => numbers.map((n) => `D-${n}` as DocKey);

/** What each person read on main, Files never on: the Docs rule. */
const MAIN: Record<Persona, ReadonlyArray<DocKey>> = {
  owner: DOC_KEYS,
  coOwner: DOC_KEYS,
  lead: keys(1, 2, 3, 4, 8, 9, 10, 11),
  member: keys(1, 2, 3, 4, 7, 8, 9, 10, 11, 15),
  memberNoClients: keys(1, 2, 3, 4, 5, 8, 9, 10, 11),
  memberNoFiles: keys(4, 6),
  projectPerson: keys(1, 2, 3, 4, 8, 9, 10, 11),
  teammate: keys(1, 2, 3, 8, 9, 10, 11),
};
/**
 * What each reads now, by the one rule: every doc but what is labelled (D-12, D-13, each draft its
 * own, D-7 Meera's priced draft), money without Money (D-8 opens to Tara alone), and mail from a
 * mailbox not theirs (D-9 the company's, D-15 Meera's own).
 */
const NOW: Record<Persona, ReadonlyArray<DocKey>> = {
  owner: DOC_KEYS,
  coOwner: DOC_KEYS,
  lead: keys(1, 2, 3, 4, 10, 11, 14),
  member: keys(1, 2, 3, 4, 7, 10, 11, 14, 15),
  memberNoClients: keys(1, 2, 3, 4, 5, 10, 11, 14),
  memberNoFiles: keys(1, 2, 3, 4, 6, 10, 11, 14),
  projectPerson: keys(1, 2, 3, 4, 10, 11, 14),
  teammate: keys(1, 2, 3, 4, 8, 10, 11, 14),
};
/** Never opened below the owner level by the one rule: labelled, or the company's mail. */
const OWNERS_ONLY: ReadonlyArray<DocKey> = keys(9, 12, 13);

describe("Files is the one rule for docs", () => {
  test("each role reads every doc but labelled ones, money without Money and others' mail, before and after the move", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      yield* seedCompany(`${t.stateDir}/attachments`);
      const before = new Map<Persona, ReadonlySet<DocKey>>();
      for (const persona of PERSONAS) before.set(persona, yield* docsSeen(persona, "main"));
      // Before the move no doc has a Files item: each opens as its home folder will, so the move
      // itself changes nobody's sight.
      for (const persona of PERSONAS)
        assert.deepStrictEqual(
          sorted(yield* docsSeen(persona, "now")),
          sorted(NOW[persona]),
          `${persona} before the move`,
        );

      assert.strictEqual(yield* t.files.syncDocs(orgId), 0);

      for (const persona of PERSONAS) {
        const was = before.get(persona)!;
        const now = yield* docsSeen(persona, "now");
        assert.deepStrictEqual(sorted(was), sorted(MAIN[persona]), `${persona} on main`);
        assert.deepStrictEqual(sorted(now), sorted(NOW[persona]), `${persona} now`);
        // Nothing labelled, and no company mail, opens to anyone below the owner level.
        assert.deepStrictEqual(
          sorted(
            OWNERS_ONLY.filter((key) => now.has(key) && !["owner", "coOwner"].includes(persona)),
          ),
          [],
          `${persona} opens nothing kept to the owners`,
        );
        // Files' own tree answers as the doc rule does; an agent's character is no Files item,
        // and mail Meera saved from her own mailbox is hers alone, the owner level's neither.
        const files = yield* inFiles(persona);
        const ownerLevel = persona === "owner" || persona === "coOwner";
        assert.deepStrictEqual(
          sorted(files),
          sorted([...now].filter((key) => key !== "D-12" && !(ownerLevel && key === "D-15"))),
          `${persona} in Files`,
        );
      }
    }));

  test("the one-time move gives every doc one item in its home, survives a stop halfway and a second run, and keeps old keys", () =>
    Effect.gen(function* () {
      const t = yield* setup;
      const sql = yield* SqlClient.SqlClient;
      yield* seedCompany(`${t.stateDir}/attachments`);
      // A doc with a later version, filed the old way, before any Files item exists.
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body,
          file_json, title, kind, summary, operations_json, actor_kind, actor_id, via,
          origin_key, created_at)
        VALUES (${orgId}, 'd1', 2, 'markdown', '# company doc, second version', NULL, 'x',
          'edited', 'Seeded', '[]', 'person', ${people.owner}, 'owner', 'seed:d1:2', 1790000000100)`;
      // A doc already in Files from a host that ran with Files on, then refiled in Docs to the
      // company: its item sits in the client's folder, which is no longer its home.
      assert.isTrue(yield* t.files.syncDoc(orgId, "d3"));
      yield* sql`UPDATE avalon_records SET party_id = NULL,
          fields_json = json_set(COALESCE(fields_json, '{}'), '$.home', 'company')
        WHERE org_id = ${orgId} AND record_id = 'd3'`;
      // Who sees what by the doc rule, with the old-way filing in place, before the move runs.
      const before = new Map<Persona, ReadonlySet<DocKey>>();
      for (const persona of PERSONAS) before.set(persona, yield* docsSeen(persona, "now"));
      // A run stopped halfway: some docs done, the rest not yet.
      for (const id of ["d1", "d2", "d4", "d5"]) assert.isTrue(yield* t.files.syncDoc(orgId, id));

      assert.strictEqual(yield* t.files.syncDocs(orgId), 0);
      const counts = () =>
        Effect.gen(function* () {
          const [files] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files
            WHERE org_id = ${orgId}`;
          const [changes] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_file_changes
            WHERE org_id = ${orgId}`;
          return [files!.n, changes!.n];
        });
      const once = yield* counts();

      // Every doc but the character: exactly one item, at its latest version, in its home folder
      // (the deleted one in Trash).
      const docs = yield* sql<{ recordId: string; key: DocKey; latest: number }>`SELECT
          r.record_id AS "recordId", r.key, (SELECT MAX(v.version) FROM avalon_doc_versions v
            WHERE v.org_id = r.org_id AND v.record_id = r.record_id) AS latest
        FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'docs'`;
      assert.strictEqual(yield* t.files.homeRoleOf(orgId, "d3"), "company");
      for (const doc of docs) {
        const items = yield* sql<{ fileId: string; docVersion: number; trashedAt: number | null }>`
          SELECT file_id AS "fileId", doc_version AS "docVersion", trashed_at AS "trashedAt"
          FROM avalon_files WHERE org_id = ${orgId} AND source_key = ${`doc:${doc.recordId}`}`;
        if (doc.key === "D-12") {
          assert.strictEqual(items.length, 0, "an agent's character stays out of Files");
          continue;
        }
        assert.strictEqual(items.length, 1, `${doc.key} has one item`);
        const item = items[0]!;
        assert.strictEqual(item.docVersion, doc.latest, `${doc.key} at its latest version`);
        if (doc.key === "D-11") {
          assert.isNotNull(item.trashedAt, "the deleted doc is in Trash");
          continue;
        }
        const home = (yield* t.files.homeRoleOf(orgId, doc.recordId))!;
        const [placed] = yield* sql<{
          role: string;
        }>`WITH RECURSIVE up(file_id, parent_id, role, depth) AS (
            SELECT file_id, parent_id, role, 0 FROM avalon_files WHERE file_id = ${item.fileId}
            UNION ALL SELECT f.file_id, f.parent_id, f.role, up.depth + 1 FROM avalon_files f
              JOIN up ON f.file_id = up.parent_id)
          SELECT role FROM up WHERE role IS NOT NULL AND depth > 0 ORDER BY depth LIMIT 1`;
        const month = /^(money\.(?:invoices|quotes)):/.exec(home);
        assert.isTrue(
          month === null ? placed!.role === home : placed!.role.startsWith(month[1]!),
          `${doc.key} filed under ${home}, found ${placed?.role}`,
        );
        // Its old address still opens it: the key leads to the same doc, and Files' item to it.
        const [byKey] = yield* sql<{ recordId: string; itemRecord: string }>`SELECT
            r.record_id AS "recordId", f.record_id AS "itemRecord" FROM avalon_records r
          JOIN avalon_files f ON f.org_id = r.org_id AND f.file_id = ${item.fileId}
          WHERE r.org_id = ${orgId} AND r.register_id = 'docs' AND r.key = ${doc.key}`;
        assert.deepStrictEqual(
          byKey,
          { recordId: doc.recordId, itemRecord: doc.recordId },
          `${doc.key} still opens by key`,
        );
      }

      // Nothing changes on a second run, nor after a restart's full sweep.
      assert.strictEqual(yield* t.files.syncDocs(orgId), 0);
      assert.deepStrictEqual(yield* counts(), once, "a second run adds nothing");
      // Nobody sees a doc after the move they did not see before it, nor loses one: the doc
      // refiled to the company after it was mirrored goes home, as the same people read it there.
      for (const persona of PERSONAS) {
        const now = yield* docsSeen(persona, "now");
        const was = before.get(persona)!;
        assert.deepStrictEqual(
          sorted([...now].filter((key) => !was.has(key))),
          [],
          `${persona} gains nothing`,
        );
        assert.deepStrictEqual(
          sorted([...was].filter((key) => !now.has(key))),
          [],
          `${persona} loses nothing`,
        );
      }
    }));
});
