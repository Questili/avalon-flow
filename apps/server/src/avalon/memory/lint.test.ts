import { expect, it } from "@effect/vitest";

import { avalonShapeFailure } from "./lint.ts";
import { folders } from "./Memory.ts";

it("allows item, journal, and INDEX.md shapes and refuses agent instruction or hidden paths", () => {
  expect(avalonShapeFailure("INDEX.md")).toBeUndefined();
  expect(avalonShapeFailure("INDEX.md/CLAUDE.md")).toBe("INDEX.md must be a file");
  expect(avalonShapeFailure("journal/2026/11-01.md")).toBeUndefined();
  expect(avalonShapeFailure("journal/2026-11-01.md")).toBeDefined();
  expect(avalonShapeFailure("journal/CLAUDE.md")).toBeDefined();
  expect(avalonShapeFailure("notes/anything.txt")).toBeUndefined();

  for (const folder of folders) {
    expect(avalonShapeFailure(`${folder}/item-1.md`)).toBeUndefined();
    for (const refused of [
      "CLAUDE.md",
      "AGENTS.md",
      "gemini.md",
      "GROK.md",
      "skill.md",
      ".claude/settings.json",
      "nested/item.md",
    ]) {
      expect(avalonShapeFailure(`${folder}/${refused}`)).toBeDefined();
    }
  }
});
