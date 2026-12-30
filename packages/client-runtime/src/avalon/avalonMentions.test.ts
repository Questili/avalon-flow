import type { AvalonChatMembersResult } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonMentionMarkdown,
  avalonMentionNames,
  avalonMentionUnclear,
  type AvalonMentionName,
} from "./avalonMentions.ts";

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

  it("reads names as the server does: the longest first, whole words only, a shared name as each", () => {
    const both = [...names, { memberId: "fin-lead", name: "Finance lead" }];
    expect(avalonMentionMarkdown("@Finance lead, check?", both, ["fin-lead"])).toBe(
      "**@Finance lead**, check?",
    );
    expect(avalonMentionMarkdown("@Finance lead, check?", both, ["fin"])).toBe(
      "@Finance lead, check?",
    );
    expect(avalonMentionMarkdown("@Financer and @finance", names, all)).toBe(
      "@Financer and **@finance**",
    );
    expect(avalonMentionMarkdown("@Sam", names, ["sam-1"])).toBe("**@Sam**");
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

describe("avalonMentionUnclear", () => {
  const named = (memberId: string, ...names: ReadonlyArray<string>) =>
    names.map((name) => ({ memberId, name }));

  it("says who a typed name could be only when it fits several", () => {
    const team = [
      ...named("lee", "Sam Lee", "sam-l"),
      ...named("patel", "Sam Patel", "sam-p"),
      ...named("rhea", "Rhea K", "rhea-k"),
    ];
    expect(avalonMentionUnclear("ok @sam can you?", team, "rhea")).toBe(
      "@sam could be: Sam Lee, Sam Patel. Use the full name.",
    );
    expect(avalonMentionUnclear("@Sam Lee and @Rhea, can you?", team, "lee")).toBeNull();
    // The writer is not one of the people it could be.
    expect(avalonMentionUnclear("@sam can you?", team, "lee")).toBeNull();
  });

  it("agrees with the host on a handle, and on two people who share a whole name", () => {
    const team = [
      ...named("shah", "Rhea Shah", "rhea"),
      ...named("mehta", "Rhea Mehta", "rhea-m"),
      ...named("sam-1", "Sam Roy", "sam-r"),
      ...named("sam-2", "Sam Roy", "sroy"),
    ];
    expect(avalonMentionUnclear("@Rhea?", team, "me")).toBeNull();
    expect(avalonMentionUnclear("@Sam?", team, "me")).toBe(
      "@Sam could be: Sam Roy (@sam-r), Sam Roy (@sroy). Use the full name.",
    );
  });
});

function member(memberId: string, principal: object, displayName: string) {
  return { memberId, principal, displayName, leftAt: null };
}
