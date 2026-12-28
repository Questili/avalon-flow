import { describe, expect, it } from "@effect/vitest";
import {
  type AvalonChartCardState,
  type AvalonMessage,
  type AvalonMessageLink,
  STORED_ID,
} from "@t3tools/contracts";

import {
  avalonDraftMarkdown,
  avalonLinkedMarkdown,
  avalonLinkTitle,
  avalonLinkOf,
  avalonMessageCopyText,
  avalonMessageGistMarkdown,
} from "./avalonMessageText.ts";
import { avalonNoticeParts } from "./avalonNotice.ts";

const agent = {
  _tag: "agent",
  agentId: "chief",
  memberId: "m",
  ownerPersonId: "rhea",
  threadId: "t",
} as unknown as AvalonMessage["author"];
const said = (body: string, extra: Partial<AvalonMessage> = {}) => ({
  author: agent,
  body,
  status: "posted" as const,
  createdAt: "2026-11-16T03:30:00.000Z",
  ...extra,
});

const FIGURES: NonNullable<AvalonMessage["embeds"]> = [
  { _tag: "visual", title: "This week", attachmentId: "att_1", height: 90 },
  {
    _tag: "chart",
    chart: { title: "Cash by month" } as unknown as AvalonChartCardState,
  },
];
const FIGURED = [
  "Two tasks are late and INV-1 is 12 days overdue.",
  "",
  "```avalon_visual This week",
  "f_aaaaaaaaaa",
  "```",
  "",
  "## Money",
  "- ₹1.2L came in.",
  "",
  "```avalon_chart",
  "f_bbbbbbbbbb",
  "```",
].join("\n");

describe("a message's figures", () => {
  it("copies only the title of an interactive figure", () => {
    const message = said("```avalon_ui Capacity\nf_abcdefghij\n```", {
      ui: [
        {
          _tag: "ui",
          v: 1,
          figureId: "f_abcdefghij",
          title: "Studio capacity",
          fallback: "Estimate weekly reviews.",
        },
      ],
    });
    expect(avalonMessageCopyText(message)).toBe("[Studio capacity]");
  });

  it("copy text names figures by title", () => {
    expect(avalonMessageCopyText(said(FIGURED, { embeds: FIGURES }))).toBe(
      [
        "Two tasks are late and INV-1 is 12 days overdue.",
        "",
        "[This week]",
        "",
        "## Money",
        "- ₹1.2L came in.",
        "",
        "[Cash by month]",
      ].join("\n"),
    );
    // A figure the host couldn't draw still says what it was.
    expect(avalonMessageCopyText(said("```avalon_chart\nf_cccccccccc\n```"))).toBe("[Chart]");
    expect(avalonMessageCopyText(said("Done."))).toBe("Done.");
  });

  it("gives a list the message's words, not its figures", () => {
    expect(avalonMessageGistMarkdown(said(FIGURED, { embeds: FIGURES }))).toBe(
      "Two tasks are late and INV-1 is 12 days overdue.",
    );
  });

  it("shows a figure still being written as its title", () => {
    expect(
      avalonDraftMarkdown(
        `Late.\n\n![This week](${STORED_ID.figure}f_aaaaaaaaaa)\n![x](https://a.example/x.png)`,
      ),
    ).toBe("Late.\n\n*Figure: This week*\n![x](https://a.example/x.png)");
  });
});

it("reads a list line from the server's preview, else from the whole body", () => {
  const message = said("## Plan\nShip on Friday.\n\n## Risks\nNone.");
  expect(avalonMessageGistMarkdown(message)).toBe("Ship on Friday.");
  expect(avalonMessageGistMarkdown(said("Done."))).toBe("Done.");
  expect(
    avalonMessageGistMarkdown(
      { ...message, body: "## Plan" },
      { gist: "Ship on Friday.", brief: false },
    ),
  ).toBe("Ship on Friday.");
});

describe("avalonLinkedMarkdown", () => {
  const links: ReadonlyArray<AvalonMessageLink> = [
    { text: "Finance", to: { _tag: "chat", chatId: "c" }, note: null },
    {
      text: "Orbit Dental",
      to: { _tag: "record", key: "C-1", kind: "client" },
      note: "Orbit Dental",
    },
    {
      text: "Orbit Dental retainer",
      to: { _tag: "record", key: "P-2", kind: "project" },
      note: "Orbit Dental retainer",
    },
    { text: "INV-1", to: { _tag: "record", key: "INV-1", kind: "entry" }, note: "INV-1" },
  ];

  it("links each text once where it is first written, outside code and existing links", () => {
    const body =
      "`INV-1` and [Finance](https://x.example): the Orbit Dental retainer, then Orbit Dental, INV-1 and Finance.";
    const linked = avalonLinkedMarkdown(body, links);
    expect(linked).toBe(
      "`INV-1` and [Finance](https://x.example): the [Orbit Dental retainer](t3-context://v1/avalon-link/2), then [Orbit Dental](t3-context://v1/avalon-link/1), [INV-1](t3-context://v1/avalon-link/3) and [Finance](t3-context://v1/avalon-link/0).",
    );
    expect(avalonLinkOf("t3-context://v1/avalon-link/1", links)?.to).toEqual(links[1]!.to);
    expect(avalonLinkOf("t3-context://v1/avalon-link/9", links)).toBeNull();
    expect(avalonLinkOf("https://x.example", links)).toBeNull();
    expect(avalonLinkedMarkdown("Ask Finance.", links, "plain")).toBe(
      "Ask [Finance](avalon-link:0).",
    );
    expect(avalonLinkOf("avalon-link:0", links)?.text).toBe("Finance");
  });

  it("a notice about one thing opens it from the whole line, and one about several from each name", () => {
    const [, client, project] = links as [AvalonMessageLink, AvalonMessageLink, AvalonMessageLink];
    expect(avalonNoticeParts("Rhea gave you client “Orbit Dental”.", [client]).whole).toBe(client);
    // An old notice whose key isn't shown still opens what it was about.
    expect(avalonNoticeParts("Rhea gave you the retainer.", [project]).whole).toBe(project);
    const many = avalonNoticeParts("“Orbit Dental retainer” and “Orbit Dental”.", [
      client,
      project,
    ]);
    expect(many.whole).toBeNull();
    expect(many.parts.map(({ text, link }) => [text, link])).toEqual([
      ["“", null],
      ["Orbit Dental retainer", project],
      ["” and “", null],
      ["Orbit Dental", client],
      ["”.", null],
    ]);
    expect(avalonNoticeParts("Nothing here.").parts).toEqual([
      { text: "Nothing here.", href: null, link: null },
    ]);
  });

  it("takes a mention's @ into its link, so @Name reads as one thing", () => {
    expect(avalonLinkedMarkdown("**@Finance** and mail@Finance", links, "plain")).toBe(
      "**[@Finance](avalon-link:0)** and mail@Finance",
    );
    expect(avalonLinkedMarkdown("@Finance, then", links, "plain")).toBe(
      "[@Finance](avalon-link:0), then",
    );
  });

  it("leaves a name in an indented code block as code, never as raw link text", () => {
    const body = "Chase it Monday.\n\n    Ref: INV-1\n    Orbit Dental\n\nThen tell Finance.";
    expect(avalonLinkedMarkdown(body, links)).toBe(
      "Chase it Monday.\n\n    Ref: INV-1\n    Orbit Dental\n\nThen tell [Finance](t3-context://v1/avalon-link/0).",
    );
    expect(avalonLinkedMarkdown("    INV-1 at the start", links, "plain")).toBe(
      "    INV-1 at the start",
    );
    // Four spaces that continue a paragraph are not code: the name there still links.
    expect(avalonLinkedMarkdown("See\n    INV-1 here.", links, "plain")).toBe(
      "See\n    [INV-1](avalon-link:3) here.",
    );
    // Straight after a heading or a rule it is code too; the heading's own words still link.
    expect(avalonLinkedMarkdown("## Finance\n    Ref: INV-1", links, "plain")).toBe(
      "## [Finance](avalon-link:0)\n    Ref: INV-1",
    );
    expect(avalonLinkedMarkdown("Paid.\n\n---\n    Ref: INV-1", links, "plain")).toBe(
      "Paid.\n\n---\n    Ref: INV-1",
    );
  });

  it("writes a key as the name its link carries, shortened, and a key without one as written", () => {
    const named: ReadonlyArray<AvalonMessageLink> = [
      { ...links[3]!, name: "INV/26-27/004" as never },
      {
        text: "W-12",
        to: { _tag: "record", key: "W-12", kind: "task" },
        note: "Check the *logo* files · Open",
        name: "Check the *logo* files for the new Orbit Dental waiting room signs" as never,
      },
    ];
    expect(
      avalonLinkedMarkdown("Sent INV-1; W-12 next; W-12 again; W-13 stays.", named, "plain"),
    ).toBe(
      "Sent [INV/26-27/004](avalon-link:0); [Check the \\*logo\\* files for the new…](avalon-link:1) next; [Check the \\*logo\\* files for the new…](avalon-link:1) again; W-13 stays.",
    );
    expect(avalonLinkTitle(named[0]!)).toBe("INV-1 · INV-1");
    expect(avalonLinkTitle(links[0]!)).toBeUndefined();
  });

  it("leaves a body with no links as written", () => {
    expect(avalonLinkedMarkdown("INV-1", undefined)).toBe("INV-1");
  });
});
