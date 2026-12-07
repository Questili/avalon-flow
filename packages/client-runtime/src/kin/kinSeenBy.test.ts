import { describe, expect, it } from "vite-plus/test";

import {
  KIN_TYPING_TTL_MS,
  kinSeenByNames,
  kinSeenByView,
  kinTypingView,
  type KinSeenByMember,
} from "./kinSeenBy.ts";

const members: ReadonlyArray<KinSeenByMember> = [
  { memberId: "m-me", displayName: "Me", kind: "person" },
  { memberId: "m-priya", displayName: "Priya", kind: "person" },
  { memberId: "m-sam", displayName: "Sam", kind: "person" },
  { memberId: "m-anita", displayName: "Anita", kind: "person" },
  { memberId: "m-agent", displayName: "Tech lead", kind: "agent" },
];

describe("kinSeenBy", () => {
  it("lists only other people whose read mark reached the message seq", () => {
    const names = kinSeenByNames({
      seq: 5,
      reads: { "m-me": 10, "m-priya": 5, "m-sam": 4, "m-anita": 7, "m-agent": 10 },
      members,
      viewerMemberId: "m-me",
    });
    expect(names).toEqual(["Priya", "Anita"]);
    expect(kinSeenByView(names)).toEqual({ kind: "names", names: ["Priya", "Anita"] });
  });

  it("switches to a count past six people", () => {
    expect(kinSeenByView(["A", "B", "C", "D", "E", "F"])).toEqual({
      kind: "names",
      names: ["A", "B", "C", "D", "E", "F"],
    });
    expect(kinSeenByView(["A", "B", "C", "D", "E", "F", "G"])).toEqual({
      kind: "count",
      count: 7,
    });
    expect(kinSeenByView([])).toEqual({ kind: "none" });
  });
});

describe("kinTypingView", () => {
  it("distinguishes one, two, and three+ active typists and drops expired entries", () => {
    const now = 10_000;
    expect(
      kinTypingView({
        typing: { "m-priya": now + KIN_TYPING_TTL_MS, "m-agent": now + KIN_TYPING_TTL_MS },
        members,
        now,
      }),
    ).toEqual({ kind: "one", name: "Priya" });
    expect(
      kinTypingView({
        typing: { "m-priya": now + 1000, "m-sam": now + 1000 },
        members,
        now,
      }),
    ).toEqual({ kind: "two", names: ["Priya", "Sam"] });
    expect(
      kinTypingView({
        typing: { "m-priya": now + 1000, "m-sam": now + 1000, "m-anita": now + 1000 },
        members,
        now,
      }),
    ).toEqual({ kind: "several", count: 3 });
    expect(kinTypingView({ typing: { "m-priya": now - 1 }, members, now })).toEqual({
      kind: "none",
    });
  });
});
