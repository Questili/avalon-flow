import { assert, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { filesTest, orgId, owner, setup } from "./files.testkit.ts";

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
});
