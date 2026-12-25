import { assert, it } from "@effect/vitest";

import { caseState, limitChecks, pageLimitChecks, sampleState, sentencesIn } from "./margin.ts";

const state = (limits: Parameters<typeof limitChecks>[0], text: string) =>
  sampleState(limitChecks(limits, text));

it.each([
  ["at the ceiling", 360, "pass"],
  ["half over the ceiling", 540, "margin"],
  ["more than half over", 541, "fail"],
] as const)("grades length %s as %s", (_, length, expected) => {
  assert.strictEqual(state({ chars: 360 }, "x".repeat(length)), expected);
});

it.each([
  ["emoji", { emoji: 0 }, ["Paid.", "Paid ✅", "Paid ✅ 🎉"]],
  ["exclamations", { exclamations: 0 }, ["Paid.", "Paid!", "Paid! Now!"]],
  ["questions", { questions: 1 }, ["Send it?", "Send it? Today?", "Send it? Today? Now?"]],
  ["sentences", { sentences: 1 }, ["Paid.", "Paid. Today.", "Paid. Today. Twice."]],
  ["bullets", { bullets: 0 }, ["One line.", "Plan:\n- send", "- send\n- wait"]],
  ["paragraphs", { paragraphs: 2 }, ["a\n\nb", "a\n\nb\n\nc", "a\n\nb\n  \nc\n\nd"]],
] as const)("grades %s one over as within margin and two over as a fail", (_, limits, texts) => {
  assert.deepStrictEqual(
    texts.map((text) => state(limits, text)),
    ["pass", "margin", "fail"],
  );
});

it("gives words the same half-over margin as characters", () => {
  const words = (count: number) => state({ words: 10 }, "word ".repeat(count));
  assert.deepStrictEqual([10, 15, 16].map(words), ["pass", "margin", "fail"]);
});

it("counts sentences of prose, not decimals, abbreviations, headings, tables or figures", () => {
  const text =
    "## Money\n\nIt costs Rs. 4.50, e.g. for paper. ₹500 is left. Paid at 5 p.m. today!\n\n- One item\n\n| a | b |\n\n![Chart. One.](avalon-figure:f_1)";
  assert.deepStrictEqual(sentencesIn(text), [
    "It costs Rs. 4.50, e.g. for paper.",
    "₹500 is left.",
    "Paid at 5 p.m. today!",
    "One item",
  ]);
});

it("reads No. as a sentence of its own unless a number follows", () => {
  const counted = (text: string) => sentencesIn(text).length;
  assert.strictEqual(counted("No. It is late. Dev has it. Ask him."), 4);
  assert.strictEqual(state({ sentences: 2 }, "No. It is late. Dev has it. Ask him."), "fail");
  assert.strictEqual(counted("Did they pay? No."), 2);
  assert.strictEqual(counted("Invoice No. 123 is late. It is due on Dec. 25 at noon."), 2);
});

it("counts no sentences in a table, with or without its outer pipes", () => {
  const bare =
    "Two are late.\n\nName | Amount\n---|---\nAcme | $10. Late.\nOrbit | $20\n\nChase Acme.";
  assert.deepStrictEqual(sentencesIn(bare), ["Two are late.", "Chase Acme."]);
  const piped = "| Name | Amount |\n| :-- | --: |\n| Acme | $10 |\nOrbit\n\nChase Acme.";
  assert.deepStrictEqual(sentencesIn(piped), ["Chase Acme."]);
  // A pipe in prose, or a rule that doesn't match the line above, makes no table.
  assert.lengthOf(sentencesIn("Use a | b here.\nThen stop."), 2);
  assert.lengthOf(sentencesIn("Ready | set | go.\n---|---\nDone."), 2);
});

it("leaves page limits out of the reply's checks and bands them on the page", () => {
  const page = { visibleWords: 100, sections: 2, maxOverlap: 0.7 };
  assert.deepStrictEqual(limitChecks({ page }, "Any reply."), []);
  const graded = (visibleWords: number, sections: number, overlap: number) =>
    sampleState(pageLimitChecks(page, { visibleWords, sections, overlap }));
  assert.strictEqual(graded(100, 2, 0.7), "pass");
  assert.strictEqual(graded(150, 3, 0.8), "margin");
  for (const over of [graded(151, 2, 0), graded(9, 4, 0), graded(9, 2, 0.81)])
    assert.strictEqual(over, "fail");
  assert.strictEqual(graded(0, 0, 0), "fail");
  assert.strictEqual(sampleState(pageLimitChecks(page, undefined)), "fail");
  assert.deepStrictEqual(pageLimitChecks(undefined, undefined), []);
});

it("fails a sample when any limit fails, even with another within margin", () => {
  assert.strictEqual(state({ chars: 10, questions: 0 }, "Why? Why??"), "fail");
  assert.strictEqual(state({ chars: 8, questions: 1 }, "Why? Why?"), "margin");
});

it("passes a margin case on 2 of 3 and fails it on 1 of 3; others need a majority", () => {
  const margin = { passes: 2, of: 3 };
  assert.strictEqual(caseState(["pass", "pass", "pass"], margin), "pass");
  assert.strictEqual(caseState(["pass", "margin", "fail"], margin), "margin");
  assert.strictEqual(caseState(["pass", "fail", "fail"], margin), "fail");
  assert.strictEqual(caseState(["pass", "fail"], margin), "fail");
  assert.strictEqual(caseState(["pass", "pass", "fail"], undefined), "pass");
  assert.strictEqual(caseState(["pass", "fail"], undefined), "fail");
  assert.strictEqual(caseState([], margin), undefined);
});
