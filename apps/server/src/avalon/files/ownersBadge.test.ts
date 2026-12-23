import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { OWNERS_ALWAYS } from "./core.ts";
import { failure, filesTest, itemOf, orgId, owner, setup } from "./files.testkit.ts";

// The 11 Dec critique's #17: Money had no "Owners only" badge where From mail had one.
const test = filesTest();

describe("the owners-only badge", () => {
  test("Money and From mail both carry it at the top of Files; the team's folders don't", () =>
    Effect.gen(function* () {
      const { files } = yield* setup;
      const { items } = yield* files.list(orgId, owner, {});
      const badged = Object.fromEntries(items.map((item) => [item.role, item.narrower === true]));
      assert.deepStrictEqual(badged, {
        clients: false,
        company: false,
        money: true,
        mail: true,
        unfiled: false,
      });
    }));

  test("folders inside Money don't repeat it: Money's own badge covers them", () =>
    Effect.gen(function* () {
      const { files, roleOf } = yield* setup;
      const { items } = yield* files.list(orgId, owner, { folderId: yield* roleOf("money") });
      assert.isTrue(items.length > 0);
      assert.isTrue(items.every((item) => item.narrower === undefined));
    }));

  test("a copy that keeps Avalon's own mark says so, and the host refuses to lift it", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const { items: inMoney } = yield* files.list(orgId, owner, {
        folderId: yield* roleOf("money"),
      });
      const bill = inMoney.find((item) => item.kind === "folder")!;
      const asked = yield* files.copy(orgId, owner, [bill.id], company);
      if (asked._tag === "wider") yield* files.copy(orgId, owner, [bill.id], company, "keepNarrow");
      const { items } = yield* files.list(orgId, owner, { folderId: company });
      const copy = items.find((item) => item.name === bill.name)!;
      assert.strictEqual(copy.ownersFixed, true);
      const lifted = yield* failure(files.setAudience(orgId, owner, copy.id, "team"));
      assert.strictEqual(lifted.message, OWNERS_ALWAYS);
      // A person's own label is theirs to lift: no fixed mark on it.
      const own = yield* upload(owner, company, "Draft.txt", "draft");
      const labelled = itemOf(yield* files.label(orgId, owner, own.id, "owners"));
      assert.strictEqual(labelled.ownersFixed, undefined);
    }));
});
