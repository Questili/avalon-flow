import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { keepRecord } from "../access/studio.testkit.ts";
import { people } from "./docSeed.testkit.ts";
import { flowTest, seedFlow } from "./docFlows.testkit.ts";
import {
  batchOf,
  coOwner,
  failure,
  filesTest,
  itemOf,
  kai,
  meera,
  orgId,
  owner,
  planOf,
  ravi,
  rhea,
  setup,
  shown,
} from "./files.testkit.ts";

// Review round 1 of the 11 Dec Files fixes: a change wider by structure is asked about whoever is
// on the team today, names who gains now, and one person's own mail never leaves them unasked.
const test = filesTest();
const nobodyBelowOwners = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_people SET removed_at = '2026-11-03T00:00:00Z'
    WHERE org_id = ${orgId} AND person_id = ${meera}`;
});

describe("asked whenever it is wider, even with nobody gaining today", () => {
  test("move: From mail into Money with nobody holding Money", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("mail"), "Payroll.txt", "pay");
      const asked = yield* files.move(orgId, owner, [file.id], yield* roleOf("money"));
      assert.deepStrictEqual(shown(asked), { _tag: "wider", gains: [] });
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: file.id })).item.parentId,
        yield* roleOf("mail"),
      );
    }));

  test("copy: From mail into Money with nobody holding Money", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("mail"), "Payroll.txt", "pay");
      const asked = yield* files.copy(orgId, owner, [file.id], yield* roleOf("money"));
      assert.deepStrictEqual(shown(asked), { _tag: "wider", gains: [] });
    }));

  test("label: lifting a file's Owners only with nobody below the owners", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("company"), "Draft.txt", "draft");
      itemOf(yield* files.label(orgId, owner, file.id, "owners"));
      yield* nobodyBelowOwners;
      assert.deepStrictEqual(shown(yield* files.label(orgId, owner, file.id, null)), {
        _tag: "wider",
        gains: [],
      });
      assert.strictEqual((yield* files.get(orgId, owner, { id: file.id })).item.audience, "owners");
    }));

  test("setAudience: opening an owners-only folder with nobody below the owners", () =>
    Effect.gen(function* () {
      const { files, roleOf } = yield* setup;
      const folder = itemOf(
        yield* files.makeFolder(orgId, owner, yield* roleOf("company"), "Plans"),
      );
      itemOf(yield* files.setAudience(orgId, owner, folder.id, "owners"));
      yield* nobodyBelowOwners;
      assert.deepStrictEqual(shown(yield* files.setAudience(orgId, owner, folder.id, "team")), {
        _tag: "wider",
        gains: [],
      });
    }));

  test("undo: putting a file back out of From mail with nobody below the owners", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("company"), "Notes.txt", "notes");
      const moved = yield* files.move(orgId, owner, [file.id], yield* roleOf("mail"));
      yield* nobodyBelowOwners;
      assert.deepStrictEqual(shown(yield* files.undo(orgId, owner, batchOf(moved))), {
        _tag: "wider",
        gains: [],
      });
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: file.id })).item.parentId,
        yield* roleOf("mail"),
      );
    }));
});

describe("a client's folder into Money is wider, by the server's own comparison", () => {
  flowTest(
    "asked whether or not anyone gains today; a Money holder shut out of the client is named",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* files.syncDocs(orgId);
        const [client] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'client:clients:1'`;
        const [money] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'money'`;
        const tap = { _tag: "person" as const, personId: rhea, ownTap: true };
        const visit = itemOf(yield* files.makeFolder(orgId, tap, client!.id, "Visit notes"));
        // Harbourline open to the team: Money holders already see it, nobody gains today, yet a
        // client's folder is closed again the day it is marked sensitive and Money is not, so asked.
        assert.deepStrictEqual(shown(yield* files.move(orgId, tap, [visit.id], money!.id)), {
          _tag: "wider",
          gains: [],
        });
        // Marked sensitive, Tara (Money, no client) is shut out of it now and would gain in Money.
        yield* keepRecord(orgId, "clients:1");
        assert.deepStrictEqual(shown(yield* files.move(orgId, tap, [visit.id], money!.id)), {
          _tag: "wider",
          gains: [{ personId: people.teammate, name: "Tara" }],
        });
        // With nobody holding Money it is still wider: asked, naming nobody now.
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE org_id = ${orgId}`;
        assert.deepStrictEqual(shown(yield* files.move(orgId, tap, [visit.id], money!.id)), {
          _tag: "wider",
          gains: [],
        });
        // The other way, out of Money into the client's folder, opens it past Money: asked too.
        const bill = itemOf(yield* files.makeFolder(orgId, tap, money!.id, "Bills to file"));
        assert.strictEqual((yield* files.move(orgId, tap, [bill.id], client!.id))._tag, "wider");
      }),
  );
});

describe("one person's own mail", () => {
  flowTest(
    "a copy of the owner's own mail asks first and names the co-owner who would see it",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* files.syncDocs(orgId);
        // D-15 was saved from Meera's own mailbox; here it is the owner's own.
        yield* sql`UPDATE avalon_doc_versions SET file_json = json_set(file_json, '$.source.privateTo', ${rhea})
        WHERE org_id = ${orgId} AND record_id = (SELECT record_id FROM avalon_docs
          WHERE org_id = ${orgId} AND key = 'D-15')`;
        const [mail] = yield* sql<{ id: string }>`SELECT f.file_id AS id FROM avalon_files f
        JOIN avalon_docs r ON r.org_id = f.org_id AND r.record_id = f.record_id
        WHERE f.org_id = ${orgId} AND r.key = 'D-15'`;
        const [company] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'company'`;
        const tap = { _tag: "person" as const, personId: rhea, ownTap: true };
        const asked = yield* files.copy(orgId, tap, [mail!.id], company!.id);
        assert.strictEqual(asked._tag, "wider");
        if (asked._tag !== "wider") return;
        assert.isTrue(asked.gains.some((one) => one.personId === people.coOwner));
        assert.isFalse(asked.canKeepNarrow);
        // Keeping the copy to the owners would still show it to the co-owner: refused, nothing made.
        const narrow = yield* failure(
          files.copy(orgId, tap, [mail!.id], company!.id, "keepNarrow"),
        );
        assert.strictEqual(narrow.reason, "invalid_state");
        const copies = yield* sql`SELECT 1 FROM avalon_files WHERE org_id = ${orgId}
        AND parent_id = ${company!.id} AND record_id IS NULL AND kind = 'file'`;
        assert.strictEqual(copies.length, 0);
      }),
  );
});

describe("a planned widening is checked again as it commits", () => {
  const demotedDuring = Effect.fnUntraced(function* (operation: "label" | "undo") {
    const { files, sql, roleOf, upload } = yield* setup;
    const company = yield* roleOf("company");
    const draft = yield* upload(owner, company, "Draft.txt", "draft");
    const batch = batchOf(yield* files.label(orgId, owner, draft.id, "owners"));
    const tap = (plan?: string) =>
      operation === "label"
        ? files.label(orgId, coOwner, draft.id, null, plan)
        : files.undo(orgId, coOwner, batch, plan);
    const asked = yield* tap();
    yield* sql`CREATE TRIGGER demote_after_tap AFTER UPDATE OF used_at ON avalon_file_plans
          BEGIN UPDATE avalon_people SET access = 'member' WHERE person_id = 'ravi'; END`;
    const demoted = yield* failure(tap(planOf(asked)));
    const [person] = yield* sql<{
      access: string;
    }>`SELECT access FROM avalon_people WHERE person_id = ${ravi}`;
    assert.strictEqual(person?.access, "member");
    const plain = yield* failure(tap());
    assert.strictEqual(plain.reason, "not_found");
    assert.deepStrictEqual(demoted, plain);
  });
  test("R-4. a co-owner demoted during label gets the same error as a member", () =>
    demotedDuring("label"));
  test("R-4. a co-owner demoted during undo gets the same error as a member", () =>
    demotedDuring("undo"));
  test("B2a. a reader gaining Files between the plan's check and its commit voids the plan", () =>
    Effect.gen(function* () {
      const { files, sql, roleOf, upload, textOf } = yield* setup;
      const company = yield* roleOf("company");
      const q4 = itemOf(yield* files.makeFolder(orgId, owner, company, "Q4"));
      itemOf(yield* files.setAudience(orgId, owner, q4.id, "owners"));
      const pay = yield* upload(owner, q4.id, "Pay.txt", "pay");
      const asked = yield* files.move(orgId, owner, [pay.id], company);
      assert.deepStrictEqual(shown(asked), {
        _tag: "wider",
        gains: [{ personId: meera, name: "Meera" }],
      });
      // Kai gets Files the moment the tap's plan is taken: after its check, before its commit.
      yield* sql`CREATE TRIGGER kai_joins AFTER UPDATE OF used_at ON avalon_file_plans
        BEGIN UPDATE avalon_people SET removed_at = NULL WHERE person_id = 'kai'; END`;
      const tapped = yield* files.move(orgId, owner, [pay.id], company, "widen", planOf(asked));
      yield* sql`DROP TRIGGER kai_joins`;
      assert.deepStrictEqual(shown(tapped), {
        _tag: "wider",
        gains: [
          { personId: kai, name: "Kai" },
          { personId: meera, name: "Meera" },
        ],
      });
      assert.strictEqual((yield* files.get(orgId, owner, { id: pay.id })).item.parentId, q4.id);
      assert.strictEqual(yield* textOf(pay.id), "pay");
      itemOf(yield* files.move(orgId, owner, [pay.id], company, "widen", planOf(tapped)));
    }));

  test("B2b. an asker who loses the owner level before the commit widens nothing", () =>
    Effect.gen(function* () {
      const { files, sql, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const draft = yield* upload(owner, company, "Draft.txt", "draft");
      itemOf(yield* files.label(orgId, owner, draft.id, "owners"));
      const asked = yield* files.label(orgId, coOwner, draft.id, null);
      // Who would see it is unchanged; the asker is a co-owner no longer by the commit.
      yield* sql`CREATE TRIGGER ravi_leaves AFTER UPDATE OF used_at ON avalon_file_plans
        BEGIN UPDATE avalon_people SET access = 'member' WHERE person_id = 'ravi'; END`;
      const exit = yield* files
        .label(orgId, coOwner, draft.id, null, planOf(asked))
        .pipe(Effect.exit);
      assert.strictEqual(exit._tag, "Failure");
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: draft.id })).item.audience,
        "owners",
      );
    }));

  test("B2c. a reader losing Files after the preview voids the plan (the Mac's control)", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("company"), "Review.txt", "draft");
      itemOf(yield* files.label(orgId, owner, file.id, "owners"));
      const first = yield* files.label(orgId, owner, file.id, null);
      yield* sql`UPDATE avalon_people SET removed_at = '2026-11-03T00:00:00Z' WHERE org_id = ${orgId} AND person_id = ${meera}`;
      const second = yield* files.label(orgId, owner, file.id, null, planOf(first));
      assert.deepStrictEqual(shown(second), { _tag: "wider", gains: [] });
      assert.strictEqual((yield* files.get(orgId, owner, { id: file.id })).item.audience, "owners");
    }));
});
