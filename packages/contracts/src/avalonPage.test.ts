import { STORED_ID } from "./avalonStoredIds.ts";
import { expect, it } from "@effect/vitest";
import {
  AVALON_SPACES_SECTION,
  avalonAsPage,
  avalonIsGreeting,
  avalonPageGist,
  avalonPageSections,
  avalonPageShape,
  avalonPageWithLines,
  avalonPlainBody,
  avalonReplyBubbles,
  avalonStripGreeting,
} from "./avalonPage.ts";

const figure = "```avalon_visual This week\nf_test000001\n```";

it("treats a figure as a page and uses its title when there is no takeaway", () => {
  expect(avalonPageShape(figure)).toBe("page");
  expect(avalonPageGist(figure)).toBe("This week");
  expect(avalonPageGist(`Two tasks are late.\n\n${figure}`)).toBe("Two tasks are late.");
});

it("removes top-level figures but leaves an example inside a longer fence", () => {
  const example = `\`\`\`\`md\n${figure}\n\`\`\`\``;
  expect(avalonPlainBody(`${figure}\n\n${example}`)).toBe(example);
});

it.each([
  [
    "into its own section, however it is headed",
    "## Needs you\n- A card waits.\n\n## Figures\n- Nothing new.\n\n## Coming up\n- A call.",
    "## Needs you\n- A card waits.\n\n## Figures\n- Nothing new.\n- Avalon Flow's line.\n\n## Coming up\n- A call.",
  ],
  [
    "as a section after Needs you when it has none",
    "## Needs you\n- A card waits.\n\n## Clients\n- Quiet.",
    "## Needs you\n- A card waits.\n\n## From your Spaces\n\n- Avalon Flow's line.\n\n## Clients\n- Quiet.",
  ],
  [
    "first when it has neither, after its greeting",
    "Good morning, Rhea.\n\n## Clients\n- Quiet.",
    "Good morning, Rhea.\n\n## From your Spaces\n\n- Avalon Flow's line.\n\n## Clients\n- Quiet.",
  ],
  [
    "never into a heading inside a code block",
    "## Needs you\n- A card waits.\n\n```md\n## From your Spaces\n```",
    "## Needs you\n- A card waits.\n\n```md\n## From your Spaces\n```\n\n## From your Spaces\n\n- Avalon Flow's line.",
  ],
])("puts Avalon's own lines in a page %s", (_, page, placed) => {
  expect(avalonPageWithLines(page, AVALON_SPACES_SECTION, ["Avalon Flow's line."])).toBe(placed);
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
  ["a label", "Today:"],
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

const EVENING = (opening: string) =>
  `${opening}Nothing was finished today.\n\nSlipped\nThe reminder about Orbit's invoices no longer applies.\n\nTomorrow\nNothing is due.`;

it.each<{
  readonly name: string;
  readonly body: string;
  readonly page: string;
  readonly underToday?: false;
}>([
  {
    name: "the evening summary's bare labels, opening with Today",
    body: EVENING("Today\n"),
    page: "## Today\nNothing was finished today.\n\n## Slipped\nThe reminder about Orbit's invoices no longer applies.\n\n## Tomorrow\nNothing is due.",
  },
  {
    name: "the evening summary's bare labels after an opening line",
    body: EVENING("Done today:\n"),
    page: "## Done today\nNothing was finished today.\n\n## Slipped\nThe reminder about Orbit's invoices no longer applies.\n\n## Tomorrow\nNothing is due.",
  },
  {
    name: "a check-in's inline labels",
    body: "Money: Orbit owes €1,200.\n\nWork: Two reviews wait.",
    page: "## Money\nOrbit owes €1,200.\n\n## Work\nTwo reviews wait.",
    underToday: false,
  },
  {
    name: "a page already headed",
    body: "## Done\nThe invoice went out.\n\nStill open\nThe call.",
    page: "## Done\nThe invoice went out.\n\nStill open\nThe call.",
  },
  {
    name: "one line, a seeded brief",
    body: "Nothing moved today.",
    page: "## Today\n\nNothing moved today.",
  },
  {
    name: "one line, any other check-in",
    body: "Nothing needs you.",
    page: "Nothing needs you.",
    underToday: false,
  },
  {
    name: "one label, any other check-in",
    body: "Slipped\nThe reminder no longer applies.",
    page: "Slipped\nThe reminder no longer applies.",
    underToday: false,
  },
  {
    name: "one inline label",
    body: "Note: nothing moved today.",
    page: "## Today\n\nNote: nothing moved today.",
  },
  {
    name: "a short sentence, a list item, a fenced line, a greeting and a lone short line",
    body: "Two things moved.\nThe rest waits.\n\n- Done\nThe invoice.\n\n```\nStill open\nthe build\n```\n\nGood evening\nHere is the day.\n\nTomorrow\n\nNothing is due.",
    page: "## Today\n\nTwo things moved.\nThe rest waits.\n\n- Done\nThe invoice.\n\n```\nStill open\nthe build\n```\n\nGood evening\nHere is the day.\n\nTomorrow\n\nNothing is due.",
  },
  {
    name: "a mail quote",
    body: "Mira wrote:\n> Can you send the invoice?\n\nOn Mon, 14 Dec at 10:02, Mira <mira@orbit.example> wrote:\n> Thanks.",
    page: "Mira wrote:\n> Can you send the invoice?\n\nOn Mon, 14 Dec at 10:02, Mira <mira@orbit.example> wrote:\n> Thanks.",
    underToday: false,
  },
])("stores a check-in as a page: $name", ({ body, page, underToday }) => {
  expect(avalonAsPage(body, underToday)).toBe(page);
  expect(avalonAsPage(page, underToday)).toBe(page);
});

it("reads a heading with a very long run of spaces or marks at once", () => {
  const wide = " ".repeat(200_000);
  expect(avalonPageShape(`# Money${wide}today\n\nAll quiet.`)).toBe("page");
  expect(avalonPageShape(`# Money${wide}##${wide}\n\nAll quiet.`)).toBe("page");
  expect(avalonPageShape(`**Money**${wide}today\n\nAll quiet.`)).toBe("bubble");
  expect(avalonReplyBubbles(`**Money**${wide}:\n\nAll quiet.`)).toHaveLength(1);
});

it("keeps standalone bold lines as body text instead of discarding them as empty headings", () => {
  const warning = "**Do not ship until paid.**";
  expect(avalonPageShape(warning)).toBe("bubble");
  expect(avalonPageSections(warning)).toEqual([{ title: null, markdown: warning }]);
  expect(avalonPageGist(warning)).toBe(warning);

  const trailing = "## Summary\nInvoice is overdue.\n\n**Do not ship until paid.**";
  expect(avalonPageSections(trailing)).toEqual([
    { title: "Summary", markdown: "Invoice is overdue.\n\n**Do not ship until paid.**" },
  ]);

  const boldOnlySection = "## Order A\nPaid.\n\n## Order B\n**Do not ship until paid.**";
  expect(avalonPageSections(boldOnlySection)).toEqual([
    { title: "Order A", markdown: "Paid." },
    { title: "Order B", markdown: "**Do not ship until paid.**" },
  ]);
});

it("strips only pure greetings and keeps substantive sentences starting with Morning", () => {
  for (const pure of [
    "Good morning!",
    "Morning,",
    "Morning!",
    "Morning, Rhea!",
    "Hi,",
    "Hey team!",
  ])
    expect(avalonIsGreeting(pure)).toBe(true);
  for (const substantive of [
    "Morning shipment cancelled.",
    "Afternoon delivery delayed.",
    "Evening shift needs coverage.",
    "Morning update: 3 invoices bounced.",
  ]) {
    expect(avalonIsGreeting(substantive)).toBe(false);
    expect(avalonStripGreeting(substantive)).toBe(substantive);
  }
  expect(avalonStripGreeting("Good morning Rhea. A quiet day.")).toBe("A quiet day.");
  expect(avalonPageGist("Morning shipment cancelled.\n\n## Today\n- Call Acme.")).toBe(
    "Morning shipment cancelled.",
  );
});
