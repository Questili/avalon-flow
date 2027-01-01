import { STORED_ID } from "./avalonStoredIds.ts";
import { expect, it } from "@effect/vitest";
import {
  avalonIsStructured,
  avalonPageGist,
  avalonPlainBody,
  avalonPreviewText,
  avalonReplyBubbles,
  avalonShowsGist,
} from "./avalonPage.ts";

const figure = "```avalon_visual This week\nf_test000001\n```";

it.each([
  ["plain sentences", "Sent the quote to Anita. She usually answers by noon.", false],
  ["a label over three items", "Today:\n- a\n- b\n- c", false],
  ["a heading in code", "```md\n## not a heading\n```", false],
  ["a heading", "## Plan\nShip on Friday.", true],
  ["a table", "| Client | Owed |\n| --- | --- |\n| Orbit | €1,200 |", true],
  ["four items", "- a\n- b\n- c\n- d", true],
  ["a figure", figure, true],
])("reads whether %s is structured", (_, body, structured) => {
  expect(avalonIsStructured(body)).toBe(structured);
});

it("a list shows an agent's structured message by one line, a person's words as written", () => {
  const body = "## Plan\nShip on Friday.";
  const message = { author: { _tag: "agent" }, status: "posted", body };
  expect(avalonShowsGist(message)).toBe(true);
  expect(avalonShowsGist({ ...message, author: { _tag: "human" } })).toBe(false);
  expect(avalonShowsGist({ ...message, status: "deleted" })).toBe(false);
  expect(avalonShowsGist({ ...message, body: "Two tasks are late.", embeds: [{}] })).toBe(true);
});

it.each([
  [
    "the first line under a heading",
    "## Plan\nShip on Friday.\n\n## Risks\nNone.",
    "Ship on Friday.",
  ],
  ["a list item without its marker", "## Today\n- Call Acme.", "Call Acme."],
  [
    "an opening line over its headings",
    "Shipment cancelled.\n\n## Today\n- Call Acme.",
    "Shipment cancelled.",
  ],
  ["words, not the figure beside them", `Two tasks are late.\n\n${figure}`, "Two tasks are late."],
  ["a figure's title when it stands alone", figure, "This week"],
  ["a heading with nothing under it", "## Empty heading", "Empty heading"],
])("gives a list %s", (_, body, gist) => {
  expect(avalonPageGist(body)).toBe(gist);
});

it("removes top-level figures but leaves an example inside a longer fence", () => {
  const example = `\`\`\`\`md\n${figure}\n\`\`\`\``;
  expect(avalonPlainBody(`${figure}\n\n${example}`)).toBe(example);
});

it.each([
  ["three paragraphs", "First.\n\nSecond.\n\nThird.", ["First.", "Second.", "Third."]],
  ["CRLF", "First.\r\n\r\nSecond.", ["First.", "Second."]],
  ["Hindi and an emoji", "समय तय है।\n\n👍", ["समय तय है।", "👍"]],
  ["one paragraph", "First.", ["First."]],
  [
    "five paragraphs",
    "One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.",
    ["One.", "Two.", "Three.", "Four.", "Five."],
  ],
  ["whitespace-only lines", "First.\n \t\nSecond.", ["First.", "Second."]],
  ["single newlines", "First.\nSecond.", ["First.\nSecond."]],
  ["empty paragraphs and edges", " \n\n First.  \n\n\n  Second.\n \n ", ["First.", "Second."]],
  ["an empty reply", " \n\t ", []],
])("splits replies with %s", (_, body, bubbles) => {
  expect(avalonReplyBubbles(body)).toEqual(bubbles);
});

it("splits twelve plain paragraphs into twelve bubbles", () => {
  const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}.`);
  expect(avalonReplyBubbles(paragraphs.join("\n\n"))).toEqual(paragraphs);
});

it.each([
  ["a heading", "## Work"],
  ["a bold line", "**Work**"],
  ["a list item", "- An item"],
  ["a table", "| Work | State |\n| --- | --- |\n| Call | Done |"],
  ["a fence", "```txt\nFirst line.\n\nLast line.\n```"],
  ["a doc fence", "```avalon_doc Plan\nd_test000001\n```"],
  ["a figure fence", figure],
  ["a figure line", `[This week](${STORED_ID.figure}f_test000001)`],
  ["a quote", "> A quoted line."],
  ["a subject line", "Subject: Tidewater Freight"],
  ["a salutation", "Hi Meera,"],
  ["a sign-off", "Thanks,"],
  ["indented code", "    vp test run"],
  ["tab-indented code", "\tvp test run"],
])("keeps a reply with %s whole", (_, block) => {
  const body = `An introduction.\n\n${block}\n\nA closing line.`;
  expect(avalonReplyBubbles(body)).toEqual([body]);
});

it("keeps a lead-in line in the bubble of the paragraph it introduces", () => {
  expect(
    avalonReplyBubbles(
      "What works: reviews.\n\nBroken, worst first:\n\nThe nightly build.\n\nThe logs.",
    ),
  ).toEqual(["What works: reviews.", "Broken, worst first:\n\nThe nightly build.", "The logs."]);
  const pair = "Three steps for Tidewater:\n\nCall them today.";
  expect(avalonReplyBubbles(pair)).toEqual([pair]);
});

it("keeps indentation on the opening line of a reply", () => {
  const body = "    vp test run\n\nThen push.";
  expect(avalonReplyBubbles(body)).toEqual([body]);
});

it("reads a heading with a very long run of spaces or marks at once", () => {
  const wide = " ".repeat(200_000);
  expect(avalonIsStructured(`# Money${wide}today\n\nAll quiet.`)).toBe(true);
  expect(avalonIsStructured(`# Money${wide}##${wide}\n\nAll quiet.`)).toBe(true);
  expect(avalonReplyBubbles(`**Money**${wide}:\n\nAll quiet.`)).toHaveLength(1);
});

it.each([
  ["- ₹4,00,000", "- ₹4,00,000"],
  ["-₹4,00,000", "-₹4,00,000"],
  ["-  Rs. 400 due", "- Rs. 400 due"],
  ["> 500 cards", "> 500 cards"],
  ["- Six hours on site", "Six hours on site"],
  ["## Plan", "Plan"],
])("keeps a mark that may belong to an amount: %s", (body, read) => {
  expect(avalonPreviewText(body)).toBe(read);
});
