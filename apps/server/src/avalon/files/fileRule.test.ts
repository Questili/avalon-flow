import { assert, describe } from "@effect/vitest";
import type { AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { people } from "./docSeed.testkit.ts";
import { flowTest, seedFlow } from "./docFlows.testkit.ts";
import * as DocItems from "./docItems.ts";
import { orgId, rhea } from "./files.testkit.ts";
import {
  ancestry,
  chainIn,
  type FilesActor,
  recordsSeen,
  sees,
  type Viewer,
  visible,
} from "./visibility.ts";

// Files judges a stored item in SQL (`fileOpen`, asked by `visible`) and a chain a change would
// leave in TypeScript (`sees`, for who would gain sight). They must say the same of every item.

const tap = (personId: AvalonPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });

describe("the one rule for files", () => {
  flowTest("the planner and the stored rule agree on every item, for every person", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const sql = yield* SqlClient.SqlClient;
      yield* files.syncDocs(orgId);
      // Every kind of gate: a task's folder, a labelled task, a label, Money, Trash.
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, created_by_kind, created_by_id, origin_key, created_at, updated_at, state,
          sensitive, marked_by_person_id, team_shared)
        VALUES (${orgId}, 't-own', 'work', 'T-8', 'Own task', 'person', ${people.member}, 'person',
            ${people.member}, 'test:t8', 1, 1, 'doing', 0, NULL, 0),
          (${orgId}, 't-marked', 'work', 'T-7', 'Marked task', 'person', ${people.lead}, 'person',
            ${people.lead}, 'test:t7', 1, 1, 'doing', 1, ${people.lead}, 0)`;
      yield* files.folderFor(orgId, "task:t-own");
      yield* files.folderFor(orgId, "task:t-marked");
      yield* files.folderFor(orgId, "project:p2");
      const [d1] = yield* sql<{ fileId: string }>`SELECT f.file_id AS "fileId" FROM avalon_files f
        JOIN avalon_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
        WHERE f.org_id = ${orgId} AND r.key = 'D-1'`;
      yield* files.label(orgId, tap(rhea), d1!.fileId, "owners");
      const [d4] = yield* sql<{ fileId: string }>`SELECT f.file_id AS "fileId" FROM avalon_files f
        JOIN avalon_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
        WHERE f.org_id = ${orgId} AND r.key = 'D-4'`;
      yield* DocItems.trash(orgId, tap(rhea), [d4!.fileId]);

      const ids = (yield* sql<{ fileId: string }>`SELECT file_id AS "fileId" FROM avalon_files
        WHERE org_id = ${orgId}`).map((row) => row.fileId);
      const rows = yield* ancestry(orgId, ids);
      const team = yield* sql<{ personId: AvalonPersonId; money: number }>`SELECT
          person_id AS "personId", COALESCE(sees_money, 0) AS money FROM avalon_people
        WHERE org_id = ${orgId} AND access = 'member'`;
      assert.isAtLeast(team.length, 5);
      let agreed = 0;
      for (const person of team) {
        const viewer: Viewer = {
          all: false,
          people: [{ personId: person.personId, owner: false, money: person.money === 1 }],
        };
        const planned = yield* recordsSeen(orgId, viewer, rows.values());
        const stored = yield* visible(orgId, viewer, ids);
        for (const id of ids) {
          const chain = chainIn(rows, id);
          assert.strictEqual(
            sees(viewer, chain, planned),
            stored.has(id),
            `${person.personId} on ${chain.map((node) => node.name).join(" › ")}`,
          );
          agreed += 1;
        }
      }
      // Both say yes and no somewhere: the comparison is not of two empty answers.
      const open = yield* visible(
        orgId,
        { all: false, people: [{ personId: people.member, owner: false, money: false }] },
        ids,
      );
      assert.isAbove(open.size, 0);
      assert.isBelow(open.size, ids.length);
      assert.strictEqual(agreed, team.length * ids.length);
    }),
  );
});
