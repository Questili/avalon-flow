import type { AvalonChatMembersResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonMentionedMembers,
  avalonMentionMarkdown,
  avalonMentionNames,
  type AvalonMentionName,
} from "./avalonMentions.ts";

// Copied from the server's `apps/server/src/avalon/chat/mentions.test.ts`: the same rule, both sides.
describe("avalonMentionedMembers, the server's parseMentions cases", () => {
  const candidates: ReadonlyArray<AvalonMentionName> = [
    { memberId: "growth", name: "Growth" },
    { memberId: "growth-lead", name: "Growth lead" },
    { memberId: "tech-lead", name: "Tech lead" },
    { memberId: "priya", name: "Priya" },
  ];

  it("matches longest name first so @Growth lead never also names Growth", () => {
    expect(avalonMentionedMembers("@Growth lead can you check?", candidates)).toEqual([
      "growth-lead",
    ]);
    expect(avalonMentionedMembers("@Growth and @Growth lead", candidates)).toEqual([
      "growth",
      "growth-lead",
    ]);
  });

  it("returns mentions in order of appearance, deduplicated, across agents and people", () => {
    expect(
      avalonMentionedMembers("Hey @Priya, ask @Tech lead and @Priya again", candidates),
    ).toEqual(["priya", "tech-lead"]);
  });

  it("ignores emails, partial words, inline code, and fenced code blocks", () => {
    expect(avalonMentionedMembers("mail@Priya @Priyank `@Tech lead`", candidates)).toEqual([]);
    expect(avalonMentionedMembers("```\n@Tech lead\n```\nHello @growth lead!", candidates)).toEqual(
      ["growth-lead"],
    );
  });

  it("names every matching member when a name is shared, while a fuller form names only its match", () => {
    const shared = [
      { memberId: "z-sam-1", name: "Sam" },
      { memberId: "z-sam-1", name: "Sam Patel" },
      { memberId: "a-sam-2", name: "Sam" },
      { memberId: "a-sam-2", name: "Sam Lee" },
    ];
    expect(avalonMentionedMembers("@Sam can you check?", shared)).toEqual(["z-sam-1", "a-sam-2"]);
    expect(avalonMentionedMembers("@Sam Patel can you check?", shared)).toEqual(["z-sam-1"]);
    expect(avalonMentionedMembers("@Sam Lee can you check?", shared)).toEqual(["a-sam-2"]);
  });
});

describe("avalonMentionNames", () => {
  it("reads each current member's name and each person's differing handle, as the server does", () => {
    const members = [
      member("m-zoya", { _tag: "person", personId: "p-zoya" }, "Zoya Sheikh"),
      member("m-me", { _tag: "person", personId: "p-me" }, "Meera Iyer"),
      member("m-same", { _tag: "person", personId: "p-same" }, "ravi"),
      member("m-fin", { _tag: "agent", agentId: "a-fin" }, "Finance"),
      member("m-old", { _tag: "agent", agentId: "a-old" }, "Old agent"),
      { ...member("m-gone", { _tag: "person", personId: "p-gone" }, "Gone"), leftAt: "x" },
    ] as unknown as AvalonChatMembersResult["members"];
    const handles = new Map([
      ["p-zoya", "zoya-s"],
      ["p-me", "meera-iyer"],
      ["p-same", "Ravi"],
      ["p-gone", "gone"],
    ]);
    expect(avalonMentionNames(members, { handles, retiredAgents: new Set(["a-old"]) })).toEqual([
      { memberId: "m-zoya", name: "Zoya Sheikh" },
      { memberId: "m-zoya", name: "zoya-s" },
      { memberId: "m-me", name: "Meera Iyer" },
      { memberId: "m-me", name: "meera-iyer" },
      { memberId: "m-same", name: "ravi" },
      { memberId: "m-fin", name: "Finance" },
    ]);
  });
});

describe("avalonMentionMarkdown", () => {
  const names: ReadonlyArray<AvalonMentionName> = [
    { memberId: "fin", name: "Finance" },
    { memberId: "zoya", name: "Zoya Sheikh" },
    { memberId: "zoya", name: "zoya-s" },
    { memberId: "sam-1", name: "Sam" },
    { memberId: "sam-2", name: "Sam" },
  ];
  const all = ["fin", "zoya", "sam-1", "sam-2"];

  it("bolds each @Name the host named, a unique person's handle included", () => {
    expect(avalonMentionMarkdown("@Finance and @zoya-s, check?", names, all)).toBe(
      "**@Finance** and **@zoya-s**, check?",
    );
    expect(avalonMentionMarkdown("@Sam?", names, ["sam-2"])).toBe("**@Sam**?");
  });

  it("leaves alone what the host did not name", () => {
    expect(avalonMentionMarkdown("@Finance and @zoya-s", names, ["zoya"])).toBe(
      "@Finance and **@zoya-s**",
    );
    expect(avalonMentionMarkdown("@Finance", names, [])).toBe("@Finance");
  });

  it("keeps links, web addresses, code and email addresses as written", () => {
    expect(avalonMentionMarkdown("[see](https://example.com/@Finance) @Finance", names, all)).toBe(
      "[see](https://example.com/@Finance) **@Finance**",
    );
    expect(avalonMentionMarkdown("[ask @Finance](https://example.com) ok", names, all)).toBe(
      "[ask @Finance](https://example.com) ok",
    );
    expect(avalonMentionMarkdown("https://example.com/@Finance @Finance", names, all)).toBe(
      "https://example.com/@Finance **@Finance**",
    );
    expect(avalonMentionMarkdown("`@Finance` and\n```\n@Finance\n```\n@Finance", names, all)).toBe(
      "`@Finance` and\n```\n@Finance\n```\n**@Finance**",
    );
    expect(avalonMentionMarkdown("mail accounts@Finance.example or @Finance", names, all)).toBe(
      "mail accounts@Finance.example or **@Finance**",
    );
  });

  it("does not double a mention the writer already made bold", () => {
    expect(avalonMentionMarkdown("**@Finance** now", names, all)).toBe("**@Finance** now");
  });
});

function member(memberId: string, principal: object, displayName: string) {
  return { memberId, principal, displayName, leftAt: null };
}
