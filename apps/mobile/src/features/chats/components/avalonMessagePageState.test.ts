import { describe, expect, it } from "vite-plus/test";

import { resolveAvalonRegularPageState } from "./avalonMessagePageState";

const LONG_CLIPPED_BODY = Array.from(
  { length: 28 },
  (_, index) => `Line ${index + 1}: detailed progress update for the release checklist.`,
).join("\n");

const SHORT_BODY = "Short update.\nAll checks are green.";

const SECTIONED_LONG_BODY = [
  "Lead summary.",
  ...Array.from(
    { length: 6 },
    (_, index) =>
      `## Section ${index + 1}\n${Array.from({ length: 5 }, (_, line) => `Item ${index + 1}.${line + 1} with notes.`).join("\n")}`,
  ),
].join("\n\n");

describe("resolveAvalonRegularPageState", () => {
  it("gives clipped regular pages Read more when folded and Show less with collapse callback when expanded", () => {
    const folded = resolveAvalonRegularPageState(LONG_CLIPPED_BODY, false);
    expect(folded.collapsible).toBe(true);
    expect(folded.folded).toBe(true);
    expect(folded.shown).toContain("Line 1:");
    expect(folded.shown).not.toContain("Line 28:");
    expect(folded.toggle).toEqual({
      action: "readMore",
      expanded: false,
      nextExpanded: true,
      notifyCollapse: false,
    });

    const expanded = resolveAvalonRegularPageState(LONG_CLIPPED_BODY, true);
    expect(expanded.collapsible).toBe(true);
    expect(expanded.folded).toBe(false);
    expect(expanded.shown).toBeUndefined();
    expect(expanded.toggle).toEqual({
      action: "showLess",
      expanded: true,
      nextExpanded: false,
      notifyCollapse: true,
    });
  });

  it("does not offer Read more or Show less for short or non-clipped section-folded pages", () => {
    const short = resolveAvalonRegularPageState(SHORT_BODY, false);
    expect(short.collapsible).toBe(false);
    expect(short.folded).toBe(false);
    expect(short.shown).toBeUndefined();
    expect(short.toggle).toBeNull();

    const sectioned = resolveAvalonRegularPageState(SECTIONED_LONG_BODY, false);
    expect(sectioned.collapsible).toBe(false);
    expect(sectioned.folded).toBe(false);
    expect(sectioned.shown).toBeUndefined();
    expect(sectioned.toggle).toBeNull();
    expect(sectioned.foldFrom).toBeLessThan(6);
  });
});
