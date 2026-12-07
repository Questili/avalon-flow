import { KinMessageId } from "@t3tools/contracts";
import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { filesTest, meera, orgId, owner, rhea, setup } from "./files.testkit.ts";

const test = filesTest();
test("inline file references carry only current names of visible live files, once per message", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload } = yield* setup;
    const shared = yield* upload(owner, yield* roleOf("company"), "Notes.txt", "first");
    const privateFile = yield* upload(owner, yield* roleOf("money"), "Private.txt", "second");
    const one = KinMessageId.make("one");
    const two = KinMessageId.make("two");
    const text = [
      {
        messageId: one,
        linkableBody: `See ${shared.id} and ${privateFile.id}, not ${shared.id} again.`,
      },
      { messageId: two, linkableBody: `Unknown: F-1; unrelated: draft-${shared.id}` },
    ];
    const namesFor = (person: typeof rhea) =>
      files
        .linkMentions(orgId, person, text)
        .pipe(
          Effect.map((links) =>
            [...links.entries()].map(([id, each]) => [id, each.map((link) => link.name)]),
          ),
        );
    assert.deepStrictEqual(yield* namesFor(rhea), [["one", ["Notes.txt", "Private.txt"]]]);
    assert.deepStrictEqual(yield* namesFor(meera), [["one", ["Notes.txt"]]]);
    yield* files.rename(orgId, owner, shared.id, "Delivery.txt");
    const links = yield* files.linkMentions(orgId, meera, text);
    assert.deepStrictEqual(links.get(one), [
      {
        text: shared.id,
        to: { _tag: "file", fileId: shared.id },
        name: "Delivery.txt",
        note: null,
      },
    ]);
    yield* files.trash(orgId, owner, [shared.id]);
    assert.deepStrictEqual(yield* namesFor(meera), []);
  }));
