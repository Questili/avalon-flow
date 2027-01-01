// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonDocDetail,
  AvalonDocEditSectionInput,
  AvalonDocSection,
  AvalonDocVersion,
  AvalonSearchResult,
} from "@t3tools/contracts/avalonDocs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordId, AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../state/runtime.ts";
import {
  createAvalonSearch,
  AVALON_SEARCH,
  AVALON_SEARCH_INITIAL,
  AVALON_SEARCH_LIMIT,
  avalonSearchFull,
  avalonSearchMessageRow,
  AVALON_DOCS,
  avalonDocChangeItem,
  avalonDocChangeLine,
  avalonDocCardDraft,
  avalonDocCopyText,
  avalonDocPieces,
  avalonSearchHit,
  avalonDocRef,
  avalonDocRefLabel,
  avalonDocEditInput,
  avalonDocEditOpen,
  avalonDocEditOutcome,
  avalonDocPrivacy,
  avalonDocReaders,
  avalonDocRestoreOutcome,
  avalonDocRestoreUndo,
  createAvalonDocEditSaver,
  avalonDocSameWords,
  avalonDocSections,
  avalonDocState,
  avalonDocVersionView,
  avalonWhatWeSellAgent,
  type AvalonSearchState,
  avalonDocFileFacts,
  avalonDocNewerVersion,
} from "./avalonDocs.ts";
import type { AvalonWorkNames } from "./avalonWork.ts";

const me = { _tag: "person", personId: AvalonPersonId.make("invented-owner") } as const;
const growth = { _tag: "agent", agentId: AvalonAgentId.make("invented-growth") } as const;
const names: AvalonWorkNames = {
  people: new Map([[me.personId, "Invented Owner"]]),
  agents: new Map([[growth.agentId, "Growth"]]),
  me: me.personId,
  zone: "UTC",
};
const now = new Date(2026, 10, 11, 16, 0);
const version = (patch: Partial<AvalonDocVersion> = {}): AvalonDocVersion => ({
  version: 2,
  at: new Date(2026, 10, 11, 14, 2).toISOString(),
  kind: "edited",
  title: "Launch plan",
  summary: "Moved the launch to 14 Dec",
  baseVersion: 1,
  restoredFrom: null,
  operations: [],
  chars: 100,
  provenance: {
    by: growth,
    via: "lead",
    wakeupId: null,
    chatId: null,
    answered: null,
    audience: "owner_only",
  },
  ...patch,
});
const section = (id: string, title: string, level: number): AvalonDocSection => ({
  id,
  title,
  level,
  chars: 1,
  hash: "h",
});

describe("avalonDocSameWords", () => {
  const file = (sha256: string, mimeType = "image/png") => ({ sha256, mimeType });
  type File = ReturnType<typeof file>;
  const diff = (from: { file?: File }, to: { file?: File }) => ({ from, to });

  it("says a new picture or file changed when the words read the same", () => {
    expect(avalonDocSameWords(diff({ file: file("a") }, { file: file("b") })).title).toBe(
      "The picture changed",
    );
    expect(
      avalonDocSameWords(
        diff({ file: file("a", "application/pdf") }, { file: file("b", "application/pdf") }),
      ).title,
    ).toBe("The file changed");
    expect(avalonDocSameWords(diff({}, { file: file("b") })).title).toBe("The picture changed");
  });

  it("says nothing changed when the file is the same too", () => {
    expect(avalonDocSameWords(diff({ file: file("a") }, { file: file("a") }))).toBe(
      AVALON_DOCS.noChanges,
    );
    expect(avalonDocSameWords(diff({}, {}))).toBe(AVALON_DOCS.noChanges);
  });
});

describe("avalonDocChangeLine", () => {
  it("says when, who and what changed", () => {
    const line = avalonDocChangeLine(
      { at: version().at, kind: "edited", summary: " Moved the launch\nto 14 Dec ", by: growth },
      names,
      now,
    );
    expect(line.lead).toMatch(/^Updated today \S*:02.* by Growth$/);
    expect(line.summary).toBe("Moved the launch to 14 Dec");
    expect(
      avalonDocChangeLine({ at: version().at, kind: "restored", summary: "", by: me }, names, now)
        .text,
    ).toMatch(/^Restored today .* by you$/);
    expect(
      avalonDocChangeLine(
        { at: version().at, kind: "restored", summary: "Restored version 10", by: me },
        names,
        now,
      ).text,
    ).toMatch(/^Restored version 10 today .* by you$/);
    expect(
      avalonDocChangeLine(
        { at: version().at, kind: "created", summary: "Created", by: growth },
        names,
        now,
      ).summary,
    ).toBeNull();
  });
});

describe("avalonSearchHit", () => {
  it("reads a snippet of markdown source as prose", () => {
    const hitInput = {
      recordId: AvalonRecordId.make("d1"),
      key: "D-1",
      kind: "docs" as const,
      title: "Launch plan",
      snippet:
        "…to everyone ## Risks - [x] Tins **late** | Box | Price | | :-- | --: | see [the brief](https://example.invalid)…",
      section: { id: "risks", title: "Risks" },
      sensitive: false,
      closed: false,
      updatedAt: version().at,
    };
    const hit = avalonSearchHit(hitInput);
    expect(hit.snippet).toBe("…to everyone Risks · Tins late Box Price see the brief…");
    // A hit on the title alone has no words to add.
    expect(
      avalonSearchHit({ ...hitInput, title: "Booking app", snippet: "Booking app" }).snippet,
    ).toBeNull();
  });

  it("shows a doc's key only when the search names it, and never for what memory keeps", () => {
    const base = {
      recordId: AvalonRecordId.make("d3"),
      title: "Fix the tins",
      snippet: "Fix the tins",
      sensitive: false,
      closed: false,
      updatedAt: version().at,
    };
    const doc = { ...base, key: "D-3", kind: "docs" } as const;
    const memory = { ...base, key: "mem-7", kind: "memory" } as const;
    const labels = [doc, { ...doc, closed: true }, memory].map((row) => {
      const hit = avalonSearchHit(row, `tins ${row.key.toLowerCase()}`);
      return [hit.identifier, hit.closed, hit.accessibilityLabel];
    });
    expect(labels).toEqual([
      ["D-3", null, "Doc: Fix the tins. D-3"],
      ["D-3", "Deleted", "Doc: Fix the tins. D-3. Deleted"],
      [null, null, "Remembered: Fix the tins"],
    ]);
    // Found by its words, a doc reads by its title alone: a key is not what a person reads.
    const byWords = avalonSearchHit(doc, "tins");
    expect([byWords.identifier, byWords.accessibilityLabel]).toEqual([null, "Doc: Fix the tins"]);
    expect(avalonSearchHit(doc, "D-").identifier).toBeNull();
    // The web gives no search words and keeps the key on every row.
    expect(avalonSearchHit(doc).identifier).toBe("D-3");
    // A snippet that ends its own sentence gets no second full stop.
    const asked = { ...doc, title: "Lumen Grove", snippet: "Ask the clinic before launch." };
    expect(avalonSearchHit(asked, "D-3").accessibilityLabel).toBe(
      "Doc: Lumen Grove. Ask the clinic before launch. D-3",
    );
  });
});

describe("avalonWhatWeSellAgent", () => {
  it("opens What we sell's ways in with the agent the host makes its keeper", () => {
    const lead = (agentId: string, domain: string, retired?: true) => ({
      agentId,
      domain,
      name: agentId,
      ...(retired ? { retired } : {}),
    });
    expect(
      avalonWhatWeSellAgent([
        lead("b", "chief-of-staff"),
        lead("c", "growth"),
        lead("a", "finance"),
      ])?.agentId,
    ).toBe("c");
    expect(
      avalonWhatWeSellAgent([lead("c", "growth", true), lead("b", "chief-of-staff")])?.agentId,
    ).toBe("b");
    // Any agent the sales rules reach keeps it before the Chief of staff; a named seat stays first.
    expect(
      avalonWhatWeSellAgent([lead("b", "chief-of-staff"), lead("d", "marketing")])?.agentId,
    ).toBe("d");
    expect(
      avalonWhatWeSellAgent([lead("b", "chief-of-staff"), lead("e", "sales-ops")])?.agentId,
    ).toBe("e");
    expect(avalonWhatWeSellAgent([lead("a", "marketing"), lead("c", "growth")])?.agentId).toBe("c");
    expect(avalonWhatWeSellAgent([lead("z", "finance"), lead("y", "social")])?.agentId).toBe("y");
    expect(avalonWhatWeSellAgent([])).toBeNull();
  });
});

describe("avalonDocSections", () => {
  const body = [
    "Opening words.",
    "",
    "# Plan",
    "Intro",
    "```md",
    "# not a heading",
    "```",
    "## Pricing ##",
    "Two plans.",
    "",
  ].join("\n");

  it("cuts the body where the host's outline does, skipping code fences", () => {
    const sections = avalonDocSections(body, [
      section("top", "", 0),
      section("plan", "Plan", 1),
      section("pricing", "Pricing", 2),
    ]);
    expect(sections?.map((held) => [held.id, held.text])).toEqual([
      ["top", "Opening words.\n"],
      ["plan", "# Plan\nIntro\n```md\n# not a heading\n```"],
      ["pricing", "## Pricing ##\nTwo plans."],
    ]);
  });

  it("gives up when the outline disagrees, so nothing is mislabelled", () => {
    expect(avalonDocSections(body, [section("plan", "Plan", 1)])).toBeNull();
    expect(
      avalonDocSections(body, [section("plan", "Plan", 1), section("pricing", "Pricing", 2)]),
    ).toBeNull();
  });
});

describe("avalonDocCopyText", () => {
  it("gives clean text: no marks, a list's items as lines, a table's rows as tab-separated cells", () => {
    const body = [
      "# Ambermill launch post",
      "",
      "We **finally** ship the _invented_ [planner](https://example.com/planner) on `Monday`.",
      "",
      "- Faster sync",
      "- [ ] Offline mode",
      "  1. On the phone",
      "",
      "3. Book the room",
      "4. Send the invite",
      "",
      "> Rhea: ~~maybe~~ yes.",
      "",
      "| Plan | Price |",
      "| --- | ---: |",
      "| Starter | 10 |",
      "| Team | *20* |",
      "",
      "```avalon_chart",
      '{"type":"bar"}',
      "```",
      "",
      "---",
      "",
      "Read [the invented thread](t3-thread:abc) or https://example.com/faq.",
    ].join("\n");
    expect(avalonDocCopyText(body)).toBe(
      [
        "Ambermill launch post",
        "",
        "We finally ship the invented planner (https://example.com/planner) on Monday.",
        "",
        "Faster sync\nOffline mode\n1. On the phone",
        "",
        "3. Book the room\n4. Send the invite",
        "",
        "Rhea: maybe yes.",
        "",
        "Plan\tPrice\nStarter\t10\nTeam\t20",
        "",
        "Read the invented thread or https://example.com/faq.",
      ].join("\n"),
    );
    // What a mail keeps besides (`listMarks`) leaves Copy text as it was.
    const extras = [
      "Write to [billing](mailto:billing@invented.example), call [the desk](tel:+10000000000), or",
      "<billing@invented.example>; see [the terms][terms].[^1] Quote your <PO number>, <b>please</b>.",
      "",
      "[terms]: https://invented.example/terms",
      "",
      "[^1]: Prices hold for 30 days.",
    ].join("\n");
    expect(avalonDocCopyText(extras)).toBe(
      "Write to billing, call the desk, or\nbilling@invented.example; see . Quote your , please.",
    );
  });

  // A draft's card copies the same clean text, and offers Send to only to the teammate it's for.
  it("a draft card: Copy text for all, Send to only for its teammate until sent", () => {
    const rhea = { personId: AvalonPersonId.make("rhea"), name: "Rhea" };
    const draft = {
      kind: "post" as const,
      text: "## Teaser\n\n**Soon** at _Harbourline_.\n",
      sendTo: rhea,
      noAccount: { service: "Instagram", by: rhea },
    };
    const teammate = avalonDocCardDraft({ key: "D-4", draft }, false, false);
    expect(teammate).toEqual({
      copyText: "Teaser\n\nSoon at Harbourline.",
      sendTo: "Send to Rhea",
      sent: null,
      noAccount: "No Instagram account is connected. Rhea can connect one on their computer.",
    });
    expect(avalonDocCardDraft({ key: "D-4", draft }, true, false)).toEqual({
      ...teammate,
      sendTo: null,
      noAccount:
        "No Instagram account is connected. You can connect one in Settings on your computer.",
    });
    const sent = { ...draft, sent: { name: "Rhea", at: "2026-11-16T06:00:00.000Z" } };
    expect(avalonDocCardDraft({ key: "D-4", draft: sent }, false, false)).toMatchObject({
      sendTo: null,
      sent: "Sent to Rhea to approve.",
    });
    const { sendTo: _sendTo, ...ownersOwn } = draft;
    expect(avalonDocCardDraft({ key: "D-4", draft: ownersOwn }, true, false)?.sendTo).toBeNull();
    // A chat she may only read takes no send from her, so the card offers none.
    expect(avalonDocCardDraft({ key: "D-4", draft }, false, true)?.sendTo).toBeNull();
    // Waiting for the owner to be back, it says so rather than that it reached them.
    const held = { ...draft, sent: { ...sent.sent, held: true as const } };
    expect(avalonDocCardDraft({ key: "D-4", draft: held }, false, false)?.sent).toBe(
      "Sent. Rhea gets it to approve when they're back.",
    );
    // The owner asked for changes first: sendable again, and it says why; sent again, it says so.
    const changesFirst = { name: "Rhea", at: "2026-11-16T07:00:00.000Z" };
    expect(
      avalonDocCardDraft({ key: "D-4", draft: { ...draft, changesFirst } }, false, false),
    ).toMatchObject({
      sendTo: "Send to Rhea",
      sent: "Rhea asked for changes first.",
    });
    expect(
      avalonDocCardDraft({ key: "D-4", draft: { ...sent, changesFirst } }, false, false),
    ).toMatchObject({
      sendTo: null,
      sent: "Sent to Rhea to approve.",
    });
    expect(avalonDocCardDraft({ key: "D-4", draft: null }, false, false)).toBeNull();
    // A long draft's card holds its opening: it says so, and Copy text fetches its version; from
    // an older host the same text is a short draft's. Changed after it went up, it may go again.
    // Its text ends with a line for older clients, which read it as the whole draft; this one
    // says so in its own line instead, and copies none of it.
    const opening = `${draft.text}\n\nThis is only the opening. Open D-4 to read the whole draft.`;
    const long = { ...draft, text: opening, whole: { version: 3, chars: 6200 } };
    expect(avalonDocCardDraft({ key: "D-4", draft: long }, false, false)).toEqual({
      ...teammate,
      long: { line: "A long draft. Open it to read all of it.", version: 3 },
    });
    const { whole: _whole, ...older } = long;
    expect(avalonDocCardDraft({ key: "D-4", draft: older }, false, false)?.copyText).toBe(
      `${teammate!.copyText}\n\nThis is only the opening. Open D-4 to read the whole draft.`,
    );
    const changed = { at: "2026-11-16T08:00:00.000Z" };
    expect(
      avalonDocCardDraft({ key: "D-4", draft: { ...long, changesFirst, changed } }, false, false),
    ).toMatchObject({
      sendTo: "Send to Rhea",
      sent: "It changed after it was sent, so it wasn't approved. Send it again.",
    });
  });
});

describe("avalonDocPieces", () => {
  const visual = (title: string, attachmentId: string) =>
    ({ _tag: "visual", title, attachmentId, height: 240 }) as const;
  const body = [
    "# Funnel",
    "```avalon_visual Funnel",
    "<p>a</p>",
    "```",
    "# Signups",
    "Before.",
    "```avalon_chart",
    "{}",
    "```",
    "```avalon_visual Trend",
    "<p>b</p>",
    "```",
    "After.",
  ].join("\n");
  const section = body.split("# Signups")[1]!;

  it("gives a section's blocks the embeds the host drew for them in the whole body", () => {
    const doc = {
      body,
      embeds: [
        visual("Funnel", "page-a"),
        { _tag: "broken", message: "Bad JSON." } as const,
        visual("Trend", "page-b"),
      ],
    };
    expect(avalonDocPieces(section, doc)).toEqual([
      { type: "text", text: "\nBefore." },
      { type: "embed", embed: { _tag: "broken", message: "Bad JSON." } },
      { type: "embed", embed: visual("Trend", "page-b") },
      { type: "text", text: "After." },
    ]);
  });

  it("says a block can't be shown when the host drew nothing, or the wrong kind, for it", () => {
    const undrawn = (kind: "chart" | "visual") => ({
      type: "embed",
      embed: { _tag: "broken", message: AVALON_DOCS.undrawn[kind] },
    });
    expect(avalonDocPieces(section, { body }).filter((piece) => piece.type === "embed")).toEqual([
      undrawn("chart"),
      undrawn("visual"),
    ]);
    const shifted = { body, embeds: [visual("Funnel", "page-a"), visual("Trend", "page-b")] };
    expect(avalonDocPieces(section, shifted).filter((piece) => piece.type === "embed")).toEqual([
      undrawn("chart"),
      undrawn("visual"),
    ]);
  });
});

describe("avalonDocRef", () => {
  it("names the doc and the section at the version on screen", () => {
    const doc = {
      key: "D-7",
      title: "Launch plan",
      version: version({ version: 4 }),
      outline: [section("pricing", "Pricing", 2)],
    };
    const ref = avalonDocRef(doc, "pricing");
    expect(ref).toMatchObject({ key: "D-7", version: 4, section: "pricing" });
    expect(avalonDocRefLabel(ref)).toBe("Launch plan › Pricing");
    // A section that is no longer in the doc points at the doc, not at nothing.
    expect(avalonDocRefLabel(avalonDocRef(doc, "gone"))).toBe("Launch plan");
  });

  it("names a hidden reference by what it is, not always as a document", () => {
    const title = "a private document";
    expect(avalonDocRefLabel({ _tag: "record", key: "INV-1", kind: "entry", title })).toBe(
      "a private record",
    );
    expect(avalonDocRefLabel({ _tag: "space", space: "mine-1", title })).toBe("a private Space");
    expect(
      avalonDocRefLabel({
        _tag: "doc",
        key: "D-1",
        version: 1,
        section: null,
        title,
        sectionTitle: null,
      }),
    ).toBe(title);
  });
});

describe("avalonDocChangeItem", () => {
  it.each([
    ["the owner level, on a doc it may change", true, true, "hand", AVALON_DOCS.change],
    ["a lead, on their project's doc", true, false, "hand", AVALON_DOCS.change],
    ["the owner level, on an older version", false, true, "agent", AVALON_DOCS.change],
    ["a lead, on a playbook", false, false, "agent", AVALON_DOCS.suggest],
    ["a member", false, false, "agent", AVALON_DOCS.suggest],
  ] as const)("%s: one Change item", (_who, byHand, ownerLevel, by, label) => {
    expect(avalonDocChangeItem({ byHand, ownerLevel })).toEqual({ by, label });
  });
});

describe("avalonDocReaders", () => {
  const project = {
    recordId: AvalonRecordId.make("p-1"),
    key: "P-1",
    title: "Lumen Grove app",
  };
  const draftOf = { name: "Zoya Sheikh" };
  const all = ["draft", "owners", "team"] as const;
  const ownerCan = ["owners", "team"] as const;
  const allChoices = [
    { id: "draft", label: "Me and owners (draft)" },
    { id: "owners", label: "Owners" },
    { id: "team", label: "The team" },
  ];
  const ownerChoices = [
    { id: "owners", label: "Owners" },
    { id: "team", label: "The team" },
  ];
  const inProject = (choices: typeof allChoices) =>
    choices.map((one) =>
      one.id === "team" ? { ...one, label: "Everyone who can open Lumen Grove app" } : one,
    );

  it.each([
    [
      "writer, draft",
      { readers: "draft" as const, readersCan: all, sensitive: true },
      "Draft. The owners read it too; nobody else does.",
      allChoices,
      "Draft. The owners read it too; nobody else does.",
    ],
    [
      "writer, owners (no project)",
      { readers: "owners" as const, readersCan: all, sensitive: false },
      "You and the owners read it.",
      allChoices,
      null,
    ],
    [
      "writer, owners (project)",
      { readers: "owners" as const, readersCan: all, project, sensitive: false },
      "You, the owners and the people on Lumen Grove app read it.",
      inProject(allChoices),
      null,
    ],
    [
      "writer, team",
      { readers: "team" as const, readersCan: all, sensitive: false },
      "Everyone on the team reads it.",
      allChoices,
      null,
    ],
    [
      "owner, draft",
      { readers: "draft" as const, readersCan: ownerCan, draftOf, sensitive: true },
      "Zoya Sheikh's draft. Only Zoya Sheikh and the owners read it.",
      ownerChoices,
      "Zoya Sheikh's draft. Only Zoya Sheikh and the owners read it.",
    ],
    [
      "from the owner's own chat",
      { readers: "owners" as const, readersCan: ownerCan, owner: growth, sensitive: false },
      "Only owners read it.",
      ownerChoices,
      null,
    ],
    [
      "owner, owners (no project)",
      { readers: "owners" as const, readersCan: ownerCan, draftOf, sensitive: false },
      "Zoya Sheikh and the owners read it.",
      ownerChoices,
      null,
    ],
    [
      "owner, owners (project)",
      { readers: "owners" as const, readersCan: ownerCan, draftOf, project, sensitive: false },
      "Zoya Sheikh, the owners and the people on Lumen Grove app read it.",
      inProject(ownerChoices),
      null,
    ],
    [
      "owner, team",
      { readers: "team" as const, readersCan: ownerCan, draftOf, sensitive: false },
      "Everyone on the team reads it.",
      ownerChoices,
      null,
    ],
  ])("%s: answer, choices and private line", (_case, doc, answer, choices, privacy) => {
    expect(avalonDocReaders(doc, names)).toEqual({ current: doc.readers, answer, choices });
    expect(avalonDocPrivacy(doc)).toBe(privacy);
  });

  it("returns null when readers is absent", () => {
    expect(avalonDocReaders({}, names)).toBeNull();
  });
});

describe("avalonDocEditOpen", () => {
  const read = (pricing: string, timeline: string) => ({
    key: AvalonRecordKey.make("D-3"),
    body: `## Pricing\n\n${pricing}\n\n## Timeline\n\n${timeline}\n`,
    outline: [
      { id: "pricing", title: "Pricing", level: 2, chars: 20, hash: `p:${pricing}` },
      { id: "timeline", title: "Timeline", level: 2, chars: 20, hash: `t:${timeline}` },
    ],
  });
  const orgId = AvalonOrgId.make("org");

  it("saves against the section as opened, whatever version arrives while the editor is open", () => {
    const v1 = read("Starter is 10.", "Launch on the 10th.");
    const opened = avalonDocEditOpen(v1, "pricing")!;
    expect(opened).toEqual({
      key: "D-3",
      section: "pricing",
      title: "Pricing",
      hash: "p:Starter is 10.",
      was: "## Pricing\n\nStarter is 10.\n",
    });
    // The same section changes underneath: the save still names version 1's text, so the host
    // refuses it rather than write the older draft over the newer change.
    const sameChanged = read("Starter is 12.", "Launch on the 10th.");
    expect(avalonDocEditOpen(sameChanged, "pricing")!.hash).toBe("p:Starter is 12.");
    expect(avalonDocEditInput(orgId, opened, "Starter is 11.", "r-1")).toEqual({
      orgId,
      key: "D-3",
      section: "pricing",
      hash: "p:Starter is 10.",
      text: "Starter is 11.",
      clientRequestId: "r-1",
    });
    // Another section changes underneath: the hash sent is still the section's own, which holds.
    const otherChanged = read("Starter is 10.", "Launch on the 20th.");
    expect(avalonDocEditInput(orgId, opened, "Starter is 11.", "r-1").hash).toBe(
      avalonDocEditOpen(otherChanged, "pricing")!.hash,
    );
    expect(avalonDocEditOpen(v1, "missing")).toBeNull();
  });
});

describe("avalonDocEditOutcome", () => {
  it("says a newer change to the section refused the edit, in its own words", () => {
    const failed = (reason: "conflict" | "not_allowed", message: string) =>
      avalonDocEditOutcome(
        AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason, message })),
        ) as AtomCommandResult<never, unknown>,
      );
    expect(failed("conflict", "Section pricing changed, hash 9f")).toEqual({
      _tag: "refused",
      moved: true,
      text: AVALON_DOCS.editMoved,
    });
    const refusal = "Only an owner or the project's lead can change this doc by hand.";
    expect(failed("not_allowed", refusal)).toEqual({
      _tag: "refused",
      moved: false,
      text: refusal,
    });
  });
});

describe("createAvalonDocEditSaver", () => {
  const orgId = AvalonOrgId.make("org");
  /** A host as `Docs.editSectionByHand` answers: a request seen before by its version, a moved section refused. */
  const host = (first: string) => {
    const versions = [first];
    const made = new Map<string, number>();
    const at = (version: number) => ({
      key: AvalonRecordKey.make("D-3"),
      body: `${versions[version - 1]}\n`,
      outline: [
        { id: "pricing", title: "Pricing", level: 2, chars: 20, hash: versions[version - 1]! },
      ],
      version: { version },
    });
    return {
      versions,
      read: () => at(versions.length),
      send: async (input: AvalonDocEditSectionInput, lost = false) => {
        const asked = JSON.stringify(input);
        const again = made.get(asked);
        const result =
          again === undefined && input.hash !== versions.at(-1)
            ? AsyncResult.failure(
                Cause.fail(new AvalonChatError({ reason: "conflict", message: "moved" })),
              )
            : AsyncResult.success(at(again ?? versions.push(input.text)));
        if (again === undefined && AsyncResult.isSuccess(result)) made.set(asked, versions.length);
        return (
          lost ? AsyncResult.failure(Cause.fail(new Error("no answer"))) : result
        ) as AtomCommandResult<AvalonDocDetail, unknown>;
      },
    };
  };
  const opening = (on: ReturnType<typeof host>) =>
    createAvalonDocEditSaver(orgId, avalonDocEditOpen(on.read(), "pricing")!, "r-1");

  it("saves on top of its own save whose answer was lost, and blames nobody", async () => {
    const on = host("## Pricing\n\n10");
    const save = opening(on);
    expect(await save("## Pricing\n\n11", (input) => on.send(input, true))).toMatchObject({
      _tag: "refused",
      moved: false,
    });
    expect(await save("## Pricing\n\n11, from May", on.send)).toMatchObject({ _tag: "saved" });
    expect(on.versions).toEqual([
      "## Pricing\n\n10",
      "## Pricing\n\n11",
      "## Pricing\n\n11, from May",
    ]);
  });

  it("still refuses over somebody else's change, made instead of the lost save or after it", async () => {
    const never = host("## Pricing\n\n10");
    const first = opening(never);
    await first("## Pricing\n\n11", async () =>
      AsyncResult.failure(Cause.fail(new Error("never arrived"))),
    );
    never.versions.push("## Pricing\n\n20");
    expect(await first("## Pricing\n\n11, from May", never.send)).toMatchObject({ moved: true });
    expect(never.versions.at(-1)).toBe("## Pricing\n\n20");

    const after = host("## Pricing\n\n10");
    const second = opening(after);
    await second("## Pricing\n\n11", (input) => after.send(input, true));
    after.versions.push("## Pricing\n\n20");
    expect(await second("## Pricing\n\n11, from May", after.send)).toMatchObject({ moved: true });
    expect(after.versions.at(-1)).toBe("## Pricing\n\n20");
  });

  it("says the section changed, not why an earlier text was refused", async () => {
    const on = host("## Pricing\n\n10");
    const save = opening(on);
    const refused = async () =>
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "invalid_state", message: "Keep the heading." })),
      ) as AtomCommandResult<AvalonDocDetail, unknown>;
    expect(await save("10", refused)).toMatchObject({ text: "Keep the heading.", moved: false });
    on.versions.push("## Pricing\n\n20");
    expect(
      await save("## Pricing\n\n11", (input) => (input.text === "10" ? refused() : on.send(input))),
    ).toMatchObject({ _tag: "refused", moved: true });
  });
});

describe("avalonDocState", () => {
  it("reads the reader's own draft an owner kept to owners only as private now, any other as gone", () => {
    const missing = (patch: { readonly privateNow?: { readonly by: string } }) =>
      avalonDocState(
        AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "not_found", message: "D-31", ...patch })),
        ),
      );
    expect(missing({ privateNow: { by: "Rhea" } })).toEqual({ _tag: "private", by: "Rhea" });
    expect(missing({})).toEqual({ _tag: "gone" });
  });
});

describe("avalonDocRestoreUndo", () => {
  it("goes over the version the restore made, and is gone once the doc has moved on", () => {
    // Version 2 was latest when version 1 came back as version 3.
    expect(avalonDocRestoreUndo(2, 2)).toBeNull();
    expect(avalonDocRestoreUndo(2, 3)).toEqual({ version: 2, latest: 3 });
    expect(avalonDocRestoreUndo(2, 4)).toBeNull();
    expect(avalonDocRestoreUndo(null, 3)).toBeNull();
  });
});

describe("avalonDocRestoreOutcome", () => {
  it("tells a newer version from a plain failure", () => {
    const refused = avalonDocRestoreOutcome(
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "conflict", message: "newer" })),
      ) as AtomCommandResult<never, unknown>,
    );
    expect(refused).toMatchObject({ _tag: "refused", moved: true });
    expect(
      avalonDocRestoreOutcome(
        AsyncResult.failure(Cause.fail(new Error("offline"))) as AtomCommandResult<never, unknown>,
      ),
    ).toMatchObject({ _tag: "refused", moved: false });
    const playbook = "D-4: chase invoice after days must be 1 to 120 days; nothing was changed.";
    expect(
      avalonDocRestoreOutcome(
        AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "invalid_state", message: playbook })),
        ) as AtomCommandResult<never, unknown>,
      ),
    ).toMatchObject({ _tag: "refused", text: playbook });
  });
});

describe("createAvalonSearch", () => {
  it("keeps only the latest words' answer", async () => {
    const states: Array<AvalonSearchState> = [];
    const waiting: Array<{
      readonly text: string;
      readonly answer: (result: AtomCommandResult<AvalonSearchResult, unknown>) => void;
    }> = [];
    const timers: Array<() => void> = [];
    const search = createAvalonSearch({
      read: ({ text }) => new Promise((answer) => waiting.push({ text, answer })),
      onChange: (state) => states.push(state),
      schedule: (run) => {
        timers.push(run);
        return () => timers.splice(timers.indexOf(run), 1);
      },
    });
    const hit = (key: string): AvalonSearchResult => ({
      hits: [
        {
          recordId: AvalonRecordId.make(key),
          key,
          kind: "docs",
          title: key,
          snippet: "",
          sensitive: false,
          closed: false,
          updatedAt: version().at,
        },
      ],
      indexed: true,
      asOf: version().at,
    });
    search.setText("lau");
    timers.shift()?.();
    search.setText("launch");
    timers.shift()?.();
    expect(waiting.map((held) => held.text)).toEqual(["lau", "launch"]);
    waiting[1]!.answer(AsyncResult.success(hit("D-2")));
    await Promise.resolve();
    waiting[0]!.answer(AsyncResult.success(hit("D-1")));
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({ answered: "launch", loading: false });
    expect(states.at(-1)?.hits?.map((held) => held.key)).toEqual(["D-2"]);
    // A host from before message search answers without them.
    expect(states.at(-1)?.messages).toEqual([]);
    search.retry();
    timers.shift()?.();
    search.suspend();
    waiting[2]!.answer(AsyncResult.success(hit("D-3")));
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({
      text: "launch",
      hits: null,
      answered: "",
      loading: false,
    });
    search.retry();
    timers.shift()?.();
    const said = {
      chatId: AvalonChatId.make("chat-1"),
      messageId: AvalonMessageId.make("m-1"),
      chat: "Launch",
      author: "Zoya",
      at: version().at,
      excerpt: "launch is Tuesday",
    };
    waiting[3]!.answer(AsyncResult.success({ ...hit("D-4"), messages: [said] }));
    await Promise.resolve();
    expect(states.at(-1)?.hits?.map((held) => held.key)).toEqual(["D-4"]);
    expect(states.at(-1)?.messages).toEqual([said]);
    search.setText("  ");
    expect(states.at(-1)).toMatchObject({ hits: null, messages: [], loading: false });

    // A failed read keeps what was found; a refused one takes it off the screen.
    search.setText("launch");
    timers.shift()?.();
    waiting[4]!.answer(AsyncResult.success({ ...hit("D-5"), messages: [said] }));
    await Promise.resolve();
    const fail = (error: unknown) =>
      AsyncResult.failure(Cause.fail(error)) as AtomCommandResult<never, unknown>;
    search.retry();
    timers.shift()?.();
    waiting[5]!.answer(fail(new Error("offline")));
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({ answered: "launch", messages: [said] });
    expect(states.at(-1)?.hits?.map((held) => held.key)).toEqual(["D-5"]);
    for (const [at, refused] of [
      [6, new AvalonChatError({ reason: "not_allowed", message: "Not yours." })],
      [
        8,
        new EnvironmentAuthorizationError({
          message: "no scope",
          requiredScope: `${STORED_ID.prefix}chat`,
        }),
      ],
    ] as const) {
      search.retry();
      timers.shift()?.();
      waiting[at]!.answer(fail(refused));
      await Promise.resolve();
      expect(states.at(-1)).toMatchObject({ hits: null, messages: [], answered: "" });
      expect(states.at(-1)?.failed).not.toBeNull();
      search.retry();
      timers.shift()?.();
      waiting[at + 1]!.answer(AsyncResult.success({ ...hit("D-6"), messages: [said] }));
      await Promise.resolve();
    }
  });

  it("continues a message search exactly once per cursor and stops at exhaustion", async () => {
    const first = {
      chatId: AvalonChatId.make("launch"),
      messageId: AvalonMessageId.make("first"),
      at: version().at,
      chat: "Launch",
      author: "Sam",
      excerpt: "launch",
    };
    const cursor = { id: first.messageId, at: first.at };
    const requests: unknown[] = [];
    let state = AVALON_SEARCH_INITIAL;
    const search = createAvalonSearch({
      schedule: (run) => {
        run();
        return () => {};
      },
      onChange: (next) => {
        state = next;
      },
      read: async ({ messageCursor }) => {
        requests.push(messageCursor);
        return AsyncResult.success({
          hits: [],
          indexed: true,
          asOf: first.at,
          ...(messageCursor === undefined
            ? { messages: [first], messageCursor: cursor }
            : { messages: [{ ...first, messageId: AvalonMessageId.make("second") }] }),
        });
      },
    });
    search.setText("launch");
    await Promise.resolve();
    await search.moreMessages();
    await search.moreMessages();
    expect(requests).toEqual([undefined, cursor]);
    expect(state.messages.map((hit) => hit.messageId)).toEqual(["first", "second"]);
  });

  it("draws a found message as who said it, in which chat, and its plain excerpt", () => {
    const said = {
      chatId: AvalonChatId.make("chat-cos"),
      messageId: AvalonMessageId.make("m-1"),
      chat: "Chief of staff",
      author: "Zoya",
      at: "2026-11-18T10:00:00.000Z",
      excerpt: "…the **budget** for March is ready",
    };
    const row = avalonSearchMessageRow(said);
    expect(row).toMatchObject({ chatId: "chat-cos", messageId: "m-1", id: "message:m-1" });
    expect(row.excerpt).toBe("…the budget for March is ready");
    expect(row.meta.startsWith("Zoya · Chief of staff · ")).toBe(true);
    expect(row.accessibilityLabel).toBe(`${row.meta}. ${row.excerpt}`);
    expect(
      avalonSearchMessageRow({ ...said, mine: true }).meta.startsWith("You · Chief of staff · "),
    ).toBe(true);
    // A direct chat carries its agent's name: once is enough.
    expect(
      avalonSearchMessageRow({ ...said, author: said.chat }).meta.match(/Chief of staff/g),
    ).toHaveLength(1);
  });

  it("asks for a set number of hits and, when the answer fills it, says to narrow", async () => {
    const asked: Array<{ readonly limit: number }> = [];
    let count = AVALON_SEARCH_LIMIT;
    let state = AVALON_SEARCH_INITIAL;
    const hit = (n: number) => ({
      recordId: AvalonRecordId.make(`D-${n}`),
      key: `D-${n}`,
      kind: "docs" as const,
      title: `D-${n}`,
      snippet: "",
      sensitive: false,
      closed: false,
      updatedAt: version().at,
    });
    const answers: Array<Promise<unknown>> = [];
    const search = createAvalonSearch({
      read: (input) => {
        asked.push(input);
        const answer = Promise.resolve(
          AsyncResult.success({
            hits: Array.from({ length: count }, (_, n) => hit(n)),
            indexed: true,
            asOf: version().at,
          }),
        );
        answers.push(answer);
        return answer;
      },
      onChange: (next) => {
        state = next;
      },
      schedule: (run) => {
        run();
        return () => {};
      },
    });
    search.setText("invoice");
    await answers.at(-1);
    await Promise.resolve();
    expect(state.hits).toHaveLength(AVALON_SEARCH_LIMIT);
    expect(asked.at(-1)).toMatchObject({ limit: AVALON_SEARCH_LIMIT });
    expect(avalonSearchFull(state)).toBe(AVALON_SEARCH.narrow(AVALON_SEARCH_LIMIT));
    count = AVALON_SEARCH_LIMIT - 1;
    search.retry();
    await answers.at(-1);
    await Promise.resolve();
    expect(state.hits).toHaveLength(AVALON_SEARCH_LIMIT - 1);
    expect(avalonSearchFull(state)).toBeNull();
  });

  // A doc's row is a Files row now: its mark is `avalonFileRow`'s (avalonFiles.test.ts).
  it("carries afterReading on doc versions", () => {
    const source = "mail from Lena Rao <lena@brightwell.example>: Launch terms";
    const v = version({ afterReading: source });
    const versionView = avalonDocVersionView(v, 1, names, now);
    expect(versionView.afterReading).toBe(source);
    expect(versionView.accessibilityLabel).toContain(`Saved after reading: ${source}`);
    expect(avalonDocVersionView(version(), 1, names, now).afterReading).toBeNull();
  });
});

describe("a made file on its chat card", () => {
  const file = {
    bytes: 145_408,
    pages: 2 as number | null,
    number: null as string | null,
    draft: true,
  };

  it("says its pages and size, and is Issued only once it has a number and isn't a draft", () => {
    expect(avalonDocFileFacts(file, 1)).toEqual({ facts: "2 pages · 142 KB", badge: "Draft" });
    // A draft may already carry the number it will get: still a draft.
    expect(avalonDocFileFacts({ ...file, number: "QST/26-27/014" }, 1).badge).toBe("Draft");
    expect(avalonDocFileFacts({ ...file, draft: false, number: "QST/26-27/014" }, 3)).toEqual({
      facts: "2 pages · 142 KB",
      badge: "Issued · QST/26-27/014",
    });
    expect(avalonDocFileFacts({ ...file, draft: false, pages: 1, bytes: 1_468_006 }, 2)).toEqual({
      facts: "1 page · 1.4 MB",
      badge: "v2",
    });
    expect(avalonDocFileFacts({ ...file, pages: null }, 1).facts).toBe("142 KB");
  });

  it("offers a newer version only when the reader's doc read is past the card's", () => {
    const version = (n: number, withFile: boolean) =>
      ({
        version: n,
        ...(withFile ? { file: { attachmentId: `att-${n}` } } : {}),
      }) as unknown as AvalonDocVersion;
    const read = (latest: number, withFile = true) => ({
      latest: version(latest, withFile),
      version: version(latest, withFile),
    });
    expect(avalonDocNewerVersion({ version: 2 }, read(2))).toBeNull();
    expect(avalonDocNewerVersion({ version: 2 }, read(1))).toBeNull();
    expect(avalonDocNewerVersion({ version: 2 }, read(3))).toEqual({
      version: 3,
      file: { attachmentId: "att-3" },
    });
    expect(avalonDocNewerVersion({ version: 2 }, read(3, false))).toEqual({
      version: 3,
      file: null,
    });
  });
});
