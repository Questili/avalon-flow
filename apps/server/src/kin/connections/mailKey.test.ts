import { assert, describe, it } from "@effect/vitest";

import { mailKey } from "./mailKey.ts";

describe("mailKey", () => {
  it("folds lead-ins, spaces and case, but not a word that starts like a lead-in", () => {
    assert.strictEqual(mailKey("  RE: Fwd:  Quarterly FIGURES "), "quarterly figures");
    assert.strictEqual(mailKey("re:view of the plan"), "re:view of the plan");
    assert.strictEqual(mailKey("Änderung"), mailKey("ÄNDERUNG"));
  });

  it("keeps a subject that is all lead-ins, so it never shares the empty key", () => {
    assert.strictEqual(mailKey("Re:"), "re:");
    assert.strictEqual(mailKey("Fwd:"), "fwd:");
    assert.notStrictEqual(mailKey("Re:"), mailKey(""));
  });

  it("folds only a header line's worth of a subject, however much it would grow", () => {
    // U+FDFA grows 18 times under compatibility folding; a megabyte of it stays a short key.
    const hostile = "ﷺ".repeat(1_000_000);
    assert.isAtMost(mailKey(hostile).length, 998 * 3);
    assert.strictEqual(mailKey(`${"a".repeat(998)}one`), mailKey(`${"a".repeat(998)}two`));
  });
});
