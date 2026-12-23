import { AvalonMemberId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { parseMentions } from "./mentions.ts";

const m = (id: string) => AvalonMemberId.make(id);

describe("parseMentions", () => {
  const candidates = [
    { memberId: m("growth"), name: "Growth" },
    { memberId: m("growth-lead"), name: "Growth lead" },
    { memberId: m("tech-lead"), name: "Tech lead" },
    { memberId: m("priya"), name: "Priya" },
  ];

  it("matches longest name first so @Growth lead never also names Growth", () => {
    expect(parseMentions("@Growth lead can you check?", candidates)).toEqual([m("growth-lead")]);
    expect(parseMentions("@Growth and @Growth lead", candidates)).toEqual([
      m("growth"),
      m("growth-lead"),
    ]);
  });

  it("returns mentions in order of appearance, deduplicated, across agents and people", () => {
    expect(parseMentions("Hey @Priya, ask @Tech lead and @Priya again", candidates)).toEqual([
      m("priya"),
      m("tech-lead"),
    ]);
  });

  it("ignores emails, partial words, inline code, and fenced code blocks", () => {
    expect(parseMentions("mail@Priya @Priyank `@Tech lead`", candidates)).toEqual([]);
    expect(parseMentions("```\n@Tech lead\n```\nHello @growth lead!", candidates)).toEqual([
      m("growth-lead"),
    ]);
  });

  it("names every matching member when a name is shared, while a fuller form names only its match", () => {
    const shared = [
      { memberId: m("z-sam-1"), name: "Sam" },
      { memberId: m("z-sam-1"), name: "Sam Patel" },
      { memberId: m("a-sam-2"), name: "Sam" },
      { memberId: m("a-sam-2"), name: "Sam Lee" },
    ];
    // Preserves candidate order rather than silently picking one winner by member ID order.
    expect(parseMentions("@Sam can you check?", shared)).toEqual([m("z-sam-1"), m("a-sam-2")]);
    expect(parseMentions("@Sam Patel can you check?", shared)).toEqual([m("z-sam-1")]);
    expect(parseMentions("@Sam Lee can you check?", shared)).toEqual([m("a-sam-2")]);
  });
});
