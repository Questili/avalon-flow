import { KinMemberId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { parseMentions } from "./mentions.ts";

const m = (id: string) => KinMemberId.make(id);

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
});
