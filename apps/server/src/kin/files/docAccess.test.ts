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
        r.key FROM kin_files f JOIN kin_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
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
        // Files' own tree answers as the doc rule does; an agent's character is no Files item.
        const files = yield* inFiles(persona);
        assert.deepStrictEqual(
          sorted(files),
          sorted([...now].filter((key) => key !== "D-12")),
          `${persona} in Files`,
        );
      }
    }));
});
