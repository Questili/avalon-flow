import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  failure,
  filesTest,
  itemOf,
  member,
  orgId,
  owner,
  setup,
  teamAgent,
} from "./files.testkit.ts";

const test = filesTest();

test("making a folder, renaming and moving still refuse visible folded clashes", () =>
  Effect.gen(function* () {
    const { files, roleOf } = yield* setup;
    const company = yield* roleOf("company");
    const unfiled = yield* roleOf("unfiled");
    yield* files.makeFolder(orgId, owner, unfiled, "Straße");
    yield* files.makeFolder(orgId, owner, company, "STRASSE");
    assert.include(
      (yield* failure(files.makeFolder(orgId, owner, company, "Straße"))).message,
      "already in",
    );
    const source = itemOf(yield* files.makeFolder(orgId, owner, unfiled, "Plans"));
    assert.include(
      (yield* failure(files.rename(orgId, owner, source.id, "STRASSE"))).message,
      "already in",
    );
    yield* files.rename(orgId, owner, source.id, "New");
    yield* files.makeFolder(orgId, owner, company, "NEW");
    assert.include(
      (yield* failure(files.move(orgId, owner, [source.id], company))).message,
      "already in",
    );
  }));

test("something in Trash comes back beside what took its name, under a new one it says", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload, textOf } = yield* setup;
    const unfiled = yield* roleOf("unfiled");
    const other = itemOf(yield* files.makeFolder(orgId, owner, unfiled, "STRASSE"));
    yield* files.trash(orgId, owner, [other.id]);
    yield* files.makeFolder(orgId, owner, unfiled, "Straße");
    const back = yield* files.restore(orgId, owner, [other.id]);
    if (back._tag !== "changed") return assert.fail("restored");
    assert.strictEqual(back.items[0]!.name, "STRASSE (2)");
    assert.deepStrictEqual(back.placed, [
      {
        id: other.id,
        folder: { id: unfiled, name: "Unfiled" },
        elsewhere: false,
        renamed: "STRASSE (2)",
      },
    ]);
    // Undo puts it back in Trash as it was there.
    yield* files.undo(orgId, owner, back.batchId);
    assert.strictEqual(
      (yield* files.list(orgId, owner, { view: "trash" })).items[0]!.name,
      "STRASSE",
    );
    // An agent's tool can't say a new name, so a taken one still refuses it.
    assert.include(
      (yield* failure(files.restore(orgId, teamAgent, [other.id]))).message,
      "already in",
    );

    const first = yield* upload(owner, unfiled, "Report.txt", "first");
    const trashed = yield* files.trash(orgId, owner, [first.id]);
    const second = yield* upload(owner, unfiled, "Report.txt", "second");
    if (trashed._tag !== "changed") return assert.fail("trashed");
    const undone = yield* files.undo(orgId, owner, trashed.batchId);
    assert.strictEqual(
      undone._tag === "changed" ? undone.placed?.[0]?.renamed : undefined,
      "Report (2).txt",
    );
    assert.strictEqual(yield* textOf(first.id), "first");
    assert.strictEqual(yield* textOf(second.id), "second");
    assert.strictEqual((yield* files.get(orgId, owner, { id: second.id })).item.name, "Report.txt");
  }));

test("copying beside the original skips a folded numbered name", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload, textOf } = yield* setup;
    const company = yield* roleOf("company");
    const original = yield* upload(owner, company, "Report.txt", "first");
    const second = yield* upload(owner, company, "REPORT (2).TXT", "second");
    const copy = itemOf(yield* files.copy(orgId, owner, [original.id], company));
    assert.strictEqual(copy.name, "Report (3).txt");
    assert.notStrictEqual(copy.id, original.id);
    assert.strictEqual(yield* textOf(copy.id), "first");
    assert.strictEqual(yield* textOf(second.id), "second");
  }));

test("a repeated upload takes the next folded name without exposing hidden siblings", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload, textOf } = yield* setup;
    const company = yield* roleOf("company");
    const first = yield* upload(owner, company, "Report.txt", "first");
    const hidden = yield* upload(owner, company, "REPORT (2).TXT", "private");
    yield* files.label(orgId, owner, hidden.id, "owners");

    const repeated = yield* upload(member, company, "Report.txt", "repeated");
    assert.strictEqual(repeated.name, "Report (2).txt");
    assert.strictEqual(yield* textOf(repeated.id), "repeated");
    assert.isUndefined(yield* files.bytesFor(orgId, member, hidden.id));

    const variant = yield* upload(owner, company, "report.txt", "variant");
    assert.strictEqual(variant.name, "report (3).txt");
    assert.strictEqual(yield* textOf(variant.id), "variant");
    assert.strictEqual(yield* textOf(first.id), "first");
    assert.strictEqual(yield* textOf(hidden.id), "private");
  }));
