import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_TYPING_SEND_EVERY_MS,
  AVALON_TYPING_TTL_MS,
  avalonLatestOwnMessage,
  avalonSeenByMembers,
  avalonSeenByNames,
  avalonSeenByText,
  avalonSeenByView,
  avalonTypingNextLapse,
  avalonTypingSender,
  avalonTypingText,
  avalonTypingView,
  type AvalonSeenByMember,
} from "./avalonSeenBy.ts";
import type { AvalonMessage } from "@t3tools/contracts/avalonChat";

const members: ReadonlyArray<AvalonSeenByMember> = [
  { memberId: "m-me", displayName: "Me", kind: "person" },
  { memberId: "m-priya", displayName: "Priya", kind: "person" },
  { memberId: "m-sam", displayName: "Sam", kind: "person" },
  { memberId: "m-anita", displayName: "Anita", kind: "person" },
  { memberId: "m-agent", displayName: "Tech lead", kind: "agent" },
];

describe("avalonSeenBy", () => {
  it("lists only other people whose read mark reached the message seq", () => {
    const names = avalonSeenByNames({
      seq: 5,
      seen: { "m-me": 10, "m-priya": 5, "m-sam": 4, "m-anita": 7, "m-agent": 10 },
      members,
      viewerMemberId: "m-me",
    });
    expect(names).toEqual(["Priya", "Anita"]);
    expect(avalonSeenByText(avalonSeenByView(names))).toBe("Seen by Priya and Anita");
  });

  it("says nothing before any read mark arrives, as from a host without them", () => {
    expect(avalonSeenByNames({ seq: 5, seen: undefined, members, viewerMemberId: "m-me" })).toEqual(
      [],
    );
    expect(avalonSeenByText(avalonSeenByView([]))).toBe("");
  });

  it("switches to a count past two people, keeping every name for the hover", () => {
    expect(avalonSeenByText(avalonSeenByView(["A"]))).toBe("Seen by A");
    const thirty = Array.from({ length: 30 }, (_, index) => `P${index}`);
    expect(avalonSeenByView(thirty)).toEqual({ kind: "count", count: 30, names: thirty });
    expect(avalonSeenByText(avalonSeenByView(thirty))).toBe("Seen by 30");
  });

  it("sits on the viewer's own latest posted message", () => {
    const message = (seq: number, personId: string | null, status = "posted") =>
      ({
        messageId: `msg-${seq}`,
        seq,
        status,
        author: personId === null ? { _tag: "agent", agentId: "a" } : { _tag: "human", personId },
      }) as unknown as AvalonMessage;
    const messages = [message(1, "me"), message(2, "me"), message(3, null), message(4, "other")];
    expect(avalonLatestOwnMessage(messages, "me")).toEqual({ messageId: "msg-2", seq: 2 });
    expect(avalonLatestOwnMessage([message(1, "me", "deleted")], "me")).toBeNull();
    expect(avalonLatestOwnMessage(messages, null)).toBeNull();
  });
});

describe("avalonSeenByMembers", () => {
  it("tells apart two people with one name by handle, and keeps everyone else as named", () => {
    const member = (memberId: string, principal: object, displayName: string, leftAt = null) => ({
      memberId,
      principal,
      displayName,
      leftAt,
    });
    const members = [
      member("m-sam1", { _tag: "person", personId: "p-sam1" }, "Sam"),
      member("m-sam2", { _tag: "person", personId: "p-sam2" }, "Sam"),
      member("m-ana", { _tag: "person", personId: "p-ana" }, "Ana"),
      member("m-fin", { _tag: "agent", agentId: "a-fin" }, "Sam"),
    ] as unknown as Parameters<typeof avalonSeenByMembers>[0];
    const handles = new Map([
      ["p-sam1", "samlee"],
      ["p-ana", "ana-k"],
    ]);
    expect(avalonSeenByMembers(members, handles).map((one) => one.displayName)).toEqual([
      "Sam @samlee",
      "Sam",
      "Ana",
      "Sam",
    ]);
  });
});

describe("avalonTypingView", () => {
  it("distinguishes one, two, and three+ active typists and drops expired entries", () => {
    const now = 10_000;
    const one = avalonTypingView({
      typing: { "m-priya": now + AVALON_TYPING_TTL_MS, "m-agent": now + AVALON_TYPING_TTL_MS },
      members,
      now,
    });
    expect(avalonTypingText(one)).toBe("Priya is typing");
    const two = avalonTypingView({
      typing: { "m-priya": now + 1000, "m-sam": now + 1000 },
      members,
      now,
    });
    expect(avalonTypingText(two)).toBe("Priya and Sam are typing");
    const several = avalonTypingView({
      typing: { "m-priya": now + 1000, "m-sam": now + 1000, "m-anita": now + 1000 },
      members,
      now,
    });
    expect(avalonTypingText(several)).toBe("3 people are typing");
    expect(avalonTypingView({ typing: { "m-priya": now - 1 }, members, now })).toEqual({
      kind: "none",
    });
  });

  it("never shows the viewer as typing", () => {
    expect(
      avalonTypingView({
        typing: { "m-me": 20_000 },
        members,
        now: 10_000,
        viewerMemberId: "m-me",
      }),
    ).toEqual({ kind: "none" });
  });

  it("names when the next mark lapses, so the line goes without a ticking clock", () => {
    expect(avalonTypingNextLapse({ a: 15_000, b: 12_000, c: 9_000 }, 10_000)).toBe(2_000);
    expect(avalonTypingNextLapse({ c: 9_000 }, 10_000)).toBeNull();
    expect(avalonTypingNextLapse(undefined, 10_000)).toBeNull();
  });
});

describe("avalonTypingSender", () => {
  it("tells the host at most every few seconds and that typing stopped once", () => {
    let now = 0;
    const sent: Array<boolean> = [];
    const sender = avalonTypingSender(
      (typing) => sent.push(typing),
      () => now,
    );
    sender.typed(true);
    now = 1_000;
    sender.typed(true);
    now = AVALON_TYPING_SEND_EVERY_MS;
    sender.typed(true);
    sender.stopped();
    sender.stopped();
    sender.typed(false);
    expect(sent).toEqual([true, true, false]);
  });
});
