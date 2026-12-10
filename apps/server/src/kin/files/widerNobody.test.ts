import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  confirm,
  failure,
  filesTest,
  itemOf,
  meera,
  member,
  orgId,
  owner,
  ownerByApiKey,
  setup,
  shown,
} from "./files.testkit.ts";

// The 11 Dec walk's S3: a move asked "More people would see this" while naming nobody.
const test = filesTest();

describe("asked only when someone would gain sight", () => {
  test("a file moved from owners-only From mail into Money, with nobody below the owners holding Money, just moves", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("mail"), "Payroll.txt", "pay");
      const moved = yield* files.move(orgId, owner, [file.id], yield* roleOf("money"));
      assert.strictEqual(itemOf(moved).parentId, yield* roleOf("money"));
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
    }));

  test("the same move names the teammate who holds Money, and lets them in only on the tap", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      yield* sql`UPDATE kin_people SET sees_money = 1 WHERE org_id = ${orgId} AND person_id = 'meera'`;
      const file = yield* upload(owner, yield* roleOf("mail"), "Payroll.txt", "pay");
      const money = yield* roleOf("money");
      const asked = yield* files.move(orgId, owner, [file.id], money);
      assert.deepStrictEqual(shown(asked), {
        _tag: "wider",
        gains: [{ personId: meera, name: "Meera" }],
      });
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
      yield* confirm((plan) =>
        plan === undefined
          ? files.move(orgId, owner, [file.id], money)
          : files.move(orgId, owner, [file.id], money, "widen", plan),
      );
      yield* files.get(orgId, member, { id: file.id });
    }));

  test("a move that narrows sight is never asked about", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(member, yield* roleOf("company"), "Visit notes.txt", "notes");
      const moved = yield* files.move(orgId, owner, [file.id], yield* roleOf("mail"));
      assert.strictEqual(moved._tag, "changed");
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
    }));

  test("nobody gaining is no way round the owner's own tap: a key still can't widen", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const file = yield* upload(owner, yield* roleOf("mail"), "Payroll.txt", "pay");
      const exit = yield* files
        .move(orgId, ownerByApiKey, [file.id], yield* roleOf("money"))
        .pipe(Effect.exit);
      assert.strictEqual(exit._tag, "Failure");
      assert.strictEqual(
        (yield* files.get(orgId, owner, { id: file.id })).item.parentId,
        yield* roleOf("mail"),
      );
    }));
});
