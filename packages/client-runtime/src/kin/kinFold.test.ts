import { describe, expect, it } from "vite-plus/test";

import { KIN_FOLD_DETAIL, KIN_FOLD_MESSAGE, kinCardFold, kinFoldStart } from "./kinFold.ts";

describe("kinFoldStart", () => {
  it("shows a short text whole", () => {
    expect(kinFoldStart("Ship it today?", KIN_FOLD_DETAIL)).toBeNull();
  });

  it("folds a long text at a word, keeping the rest for Show more", () => {
    const text = "Invented terms for the warehouse lease. ".repeat(40);
    const start = kinFoldStart(text, KIN_FOLD_DETAIL)!;
    expect(start.length).toBeLessThanOrEqual(KIN_FOLD_DETAIL.chars);
    expect(text.startsWith(start)).toBe(true);
    expect(start.endsWith(" ")).toBe(false);
  });

  it("folds many short lines after the first few", () => {
    const text = Array.from({ length: 60 }, (_, at) => `Line ${at + 1}`).join("\n");
    expect(kinFoldStart(text, KIN_FOLD_MESSAGE)).toBe(text.split("\n").slice(0, 40).join("\n"));
  });

  it("never splits a character where there is no space to cut at", () => {
    const fold = { chars: 11, lines: 8 };
    // A surrogate pair across the cut: the whole emoji goes, not half of it.
    expect(kinFoldStart("あいうえおかきくけこ😀さ", fold)).toBe("あいうえおかきくけこ");
    // A joined emoji family and a skin tone stay whole or go whole.
    for (const text of ["abcdefghij👩‍👩‍👧tail", "abcdefghij👍🏽tail", "abcdefghije\u0301tail"]) {
      const start = kinFoldStart(text, fold)!;
      expect(start).toBe("abcdefghij");
      expect(text.startsWith(start)).toBe(true);
    }
  });
});

describe("kinCardFold", () => {
  it("folds nothing on a card waiting for its answer, and its detail once settled", () => {
    expect(kinCardFold(true)).toBeNull();
    expect(kinCardFold(false)).toBe(KIN_FOLD_DETAIL);
  });
});
