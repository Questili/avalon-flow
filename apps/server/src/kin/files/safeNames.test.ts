import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { failure, filesTest, itemOf, member, orgId, owner, setup } from "./files.testkit.ts";

const test = filesTest();

test("making a folder, renaming, moving and restoring still refuse visible folded clashes", () =>
  Effect.gen(function* () {
    const { files, roleOf } = yield* setup;
    const company = yield* roleOf("company");
    const unfiled = yield* roleOf("unfiled");
    const other = itemOf(yield* files.makeFolder(orgId, owner, unfiled, "STRASSE"));
    yield* files.trash(orgId, owner, [other.id]);
    yield* files.makeFolder(orgId, owner, unfiled, "Straße");
    assert.include((yield* failure(files.restore(orgId, owner, [other.id]))).message, "already in");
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
