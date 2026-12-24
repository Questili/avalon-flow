import { assert, it } from "@effect/vitest";

import { asMeant, asMeantForPull } from "./asMeant.ts";

const meant = (tool: string, args: Record<string, unknown>) => {
  const given = { ...args };
  asMeant(tool, given);
  return given;
};

it.each([
  ["docs_search", { query: "Grove" }, { text: "Grove" }],
  ["memory_read", { path: "facts/a.md" }, { id: "facts/a.md" }],
  ["message_replace", { messageId: "m1", text: "New" }, { messageId: "m1", body: "New" }],
  ["doc_read", { key: "D-4", section: "s2" }, { key: "D-4", sections: ["s2"] }],
  ["avalon_github_read", { path: "a.ts", from: 40, to: 90 }, { path: "a.ts", line: 40 }],
  ["avalon_github_read", { path: "a.ts", startLine: 4, endLine: 9 }, { path: "a.ts", line: 4 }],
  // Reading on by byte, as an answer names it, is left alone.
  ["avalon_github_read", { path: "a.ts", from: 40, line: 3 }, { path: "a.ts", from: 40, line: 3 }],
  ["avalon_github_read", { path: "a.ts", from: 40 }, { path: "a.ts", from: 40 }],
  // Both names given: which one is meant isn't clear, so the tool refuses it.
  ["docs_search", { query: "Grove", text: "Oak" }, { query: "Grove", text: "Oak" }],
  ["space_find", { query: "Grove" }, { query: "Grove" }],
])("%s %j is read as %j", (tool, args, expected) => {
  assert.deepStrictEqual(meant(tool, args), expected);
});

it("a review turn's calls go to its own pull request, and another one's stay as they were", () => {
  const pull = { repo: "invented-org/app", number: 7 };
  const forPull = (tool: string, args: Record<string, unknown>) => {
    const given = { ...args };
    asMeantForPull(tool, given, pull);
    return given;
  };
  const review = "avalon_github_review";
  assert.deepStrictEqual(forPull(review, { body: "Fine." }), { body: "Fine.", ...pull });
  assert.deepStrictEqual(forPull(review, { number: 7 }), pull);
  assert.deepStrictEqual(forPull(review, { number: 8 }), { number: 8 });
  assert.deepStrictEqual(forPull(review, { repo: "else/app" }), { repo: "else/app" });
  const diff = "avalon_github_diff";
  assert.deepStrictEqual(forPull(diff, { repo: "Invented-Org/app", number: 7, from: 9 }), {
    from: 9,
  });
  assert.deepStrictEqual(forPull(diff, { number: 8 }), { number: 8 });
});
