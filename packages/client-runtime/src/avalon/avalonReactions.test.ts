import {
  AVALON_REACTION_EMOJI,
  type AvalonChatMember,
  type AvalonReaction,
  type AvalonReactionEmoji,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import {
  indexAvalonMembersById,
  indexAvalonReactionsByMessage,
  avalonReactionChipsForMessage,
} from "./avalonReactions.ts";
import { avalonMessageReactable } from "./react/useAvalonChatReactions.ts";

const makeReaction = (
  messageId: string,
  memberId: string,
  emoji: AvalonReactionEmoji,
  removedAt: string | null = null,
): AvalonReaction =>
  ({
    orgId: "org-1",
    chatId: "chat-1",
    messageId,
    memberId,
    emoji,
    createdAt: "2026-01-01T00:00:00.000Z",
    removedAt,
  }) as unknown as AvalonReaction;

const makeMember = (memberId: string, role: string): AvalonChatMember =>
  ({
    memberId,
    role,
    principal: { _tag: "person", personId: `p-${memberId}` },
  }) as unknown as AvalonChatMember;

describe("avalonMessageReactable", () => {
  it("takes a reaction on an open question and refuses answered, closed, ask and send cards", () => {
    const reactable = (state: object, closedAt: string | null = null) =>
      avalonMessageReactable({ status: "posted", widgetId: "choice:1" as never }, {
        type: "choice",
        state: { question: "Ship today?", ...state },
        closedAt,
      } as never);
    expect(reactable({ answer: null })).toBe(true);
    expect(reactable({})).toBe(true);
    expect(reactable({ answer: { optionId: "yes" } })).toBe(false);
    expect(reactable({ answer: null }, "2026-01-01T00:00:00.000Z")).toBe(false);
    expect(reactable({ answer: null, askId: "ask-1" })).toBe(false);
    expect(reactable({ answer: null, send: {} })).toBe(false);
  });
});

describe("indexAvalonMembersById", () => {
  it("indexes members by memberId and keeps the first entry on duplicate ids", () => {
    const first = makeMember("m1", "owner");
    const dup = makeMember("m1", "member");
    const second = makeMember("m2", "member");

    const indexed = indexAvalonMembersById([first, dup, second]);

    expect(indexed.size).toBe(2);
    expect(indexed.get("m1")).toBe(first);
    expect(indexed.get("m2")).toBe(second);
    expect(indexed.get("m3")).toBeUndefined();
  });
});

describe("indexAvalonReactionsByMessage", () => {
  it("groups active reactions by messageId and excludes withdrawn entries", () => {
    const r1 = makeReaction("m1", "u1", "👍");
    const r2 = makeReaction("m2", "u2", "❤️");
    const r3 = makeReaction("m1", "u3", "🔥");
    const withdrawn = makeReaction("m1", "u4", "👍", "2026-01-01T00:05:00.000Z");
    const withdrawnOnly = makeReaction("m3", "u1", "🎉", "2026-01-01T00:05:00.000Z");

    const indexed = indexAvalonReactionsByMessage([r1, r2, r3, withdrawn, withdrawnOnly]);

    expect(indexed.size).toBe(2);
    expect(indexed.get("m1")).toEqual([r1, r3]);
    expect(indexed.get("m2")).toEqual([r2]);
    expect(indexed.get("m3")).toBeUndefined();
  });
});

describe("avalonReactionChipsForMessage", () => {
  it("emits chips in canonical AVALON_REACTION_EMOJI order with counts, mine, and VoiceOver labels", () => {
    const reactions: ReadonlyArray<AvalonReaction> = [
      makeReaction("m1", "u2", "💯"),
      makeReaction("m1", "u1", "❤️"),
      makeReaction("m1", "me", "❤️"),
      makeReaction("m1", "u2", "❤️"),
      makeReaction("m1", "me", "👍"),
      makeReaction("m1", "u1", "👍", "2026-01-01T00:05:00.000Z"),
      makeReaction("m2", "u1", "🔥"),
    ];
    const names = (memberId: string) =>
      memberId === "u1" ? "Ada" : memberId === "u2" ? "Ben" : null;

    const indexed = indexAvalonReactionsByMessage(reactions);
    const chips = avalonReactionChipsForMessage(indexed.get("m1"), "me", names);

    expect(chips).toEqual([
      { emoji: "👍", count: 1, mine: true, label: "thumbs up, 1, you" },
      { emoji: "❤️", count: 3, mine: true, label: "heart, 3, you and Ada and Ben" },
      { emoji: "💯", count: 1, mine: false, label: "hundred, 1, Ben" },
    ]);
    expect(chips.map((chip) => chip.emoji)).toEqual(
      AVALON_REACTION_EMOJI.filter((emoji) => emoji === "👍" || emoji === "❤️" || emoji === "💯"),
    );
  });

  it("ignores null names in labels while preserving counts and handles null viewerMemberId", () => {
    const reactions = [
      makeReaction("m1", "u1", "👍"),
      makeReaction("m1", "u2", "👍"),
      makeReaction("m1", "u3", "👍"),
    ];
    const nameOf = (memberId: string) => (memberId === "u2" ? "Ada" : null);

    expect(avalonReactionChipsForMessage(reactions, "u1", nameOf)).toEqual([
      { emoji: "👍", count: 3, mine: true, label: "thumbs up, 3, you and Ada" },
    ]);
    expect(avalonReactionChipsForMessage(reactions, null, () => null)).toEqual([
      { emoji: "👍", count: 3, mine: false, label: "thumbs up, 3" },
    ]);
  });

  it("reuses a frozen empty array when a message has no active reactions", () => {
    const withdrawn = [makeReaction("m1", "u1", "👍", "2026-01-01T00:05:00.000Z")];

    const fromUndefined = avalonReactionChipsForMessage(undefined, "me");
    const fromEmpty = avalonReactionChipsForMessage([], "me");
    const fromWithdrawn = avalonReactionChipsForMessage(withdrawn, "me");

    expect(fromUndefined).toEqual([]);
    expect(Object.isFrozen(fromUndefined)).toBe(true);
    expect(fromEmpty).toBe(fromUndefined);
    expect(fromWithdrawn).toBe(fromUndefined);
  });
});
