import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  confirm,
  failure,
  filesTest,
  itemOf,
  member,
  orgId,
  owner,
  setup,
} from "./files.testkit.ts";

// The review's P1-1: under Money, Avalon's own owners-only mark opens to people with Money; a person's
// "owners only" label, and a move kept narrow, keep a thing to the owners, Money or not.

const test = filesTest();

describe("owners only under Money", () => {
  test("an owner's label on a Money folder Avalon made keeps it from a teammate with Money", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE org_id = ${orgId} AND person_id = 'meera'`;
      const bills = yield* roleOf("money.bills");
      const file = yield* upload(owner, bills, "Fuel receipt.txt", "fuel");
      yield* files.get(orgId, member, { id: file.id });
      itemOf(yield* files.setAudience(orgId, owner, bills, "owners"));
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
      // Lifting the owner's own mark gives it back to Money, as Avalon filed it.
      yield* confirm((plan) => files.setAudience(orgId, owner, bills, "team", plan));
      yield* files.get(orgId, member, { id: file.id });
    }));

  test("From mail moved into Money kept narrow stays the owners'", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, sql } = yield* setup;
      yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE org_id = ${orgId} AND person_id = 'meera'`;
      const mail = yield* roleOf("mail");
      const file = yield* upload(owner, mail, "Notes.txt", "the owner's own notes");
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
      yield* files.move(orgId, owner, [mail], yield* roleOf("money"), "keepNarrow");
      assert.strictEqual(
        (yield* failure(files.get(orgId, member, { id: file.id }))).reason,
        "not_found",
      );
    }));
});
