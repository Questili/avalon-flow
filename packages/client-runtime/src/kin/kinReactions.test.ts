import {
  KIN_REACTION_EMOJI,
  type KinChatMember,
  type KinReaction,
  type KinReactionEmoji,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  indexKinMembersById,
  indexKinReactionsByMessage,
  kinReactionChipsForMessage,
} from "./kinReactions.ts";
import { kinMessageReactable } from "./react/useKinChatReactions.ts";

const makeReaction = (
  messageId: string,
  memberId: string,
  emoji: KinReactionEmoji,
  removedAt: string | null = null,
): KinReaction =>
  ({
    orgId: "org-1",
    chatId: "chat-1",
    messageId,
    memberId,
    emoji,
    createdAt: "2026-01-01T00:00:00.000Z",
    removedAt,
  }) as unknown as KinReaction;

const makeMember = (memberId: string, role: string): KinChatMember =>
  ({
    memberId,
    role,
    principal: { _tag: "person", personId: `p-${memberId}` },
  }) as unknown as KinChatMember;

describe("kinMessageReactable", () => {
  it("takes a reaction on an open question and refuses answered, closed, ask and send cards", () => {
    const reactable = (state: object, closedAt: string | null = null) =>
      kinMessageReactable({ status: "posted", widgetId: "choice:1" as never }, {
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

describe("indexKinMembersById", () => {
  it("indexes members by memberId and keeps the first entry on duplicate ids", () => {
    const first = makeMember("m1", "owner");
    const dup = makeMember("m1", "member");
    const second = makeMember("m2", "member");

    const indexed = indexKinMembersById([first, dup, second]);

    expect(indexed.size).toBe(2);
    expect(indexed.get("m1")).toBe(first);
    expect(indexed.get("m2")).toBe(second);
    expect(indexed.get("m3")).toBeUndefined();
  });
});

describe("indexKinReactionsByMessage", () => {
  it("groups active reactions by messageId and excludes withdrawn entries", () => {
    const r1 = makeReaction("m1", "u1", "👍");
    const r2 = makeReaction("m2", "u2", "❤️");
    const r3 = makeReaction("m1", "u3", "🔥");
    const withdrawn = makeReaction("m1", "u4", "👍", "2026-01-01T00:05:00.000Z");
    const withdrawnOnly = makeReaction("m3", "u1", "🎉", "2026-01-01T00:05:00.000Z");

    const indexed = indexKinReactionsByMessage([r1, r2, r3, withdrawn, withdrawnOnly]);

    expect(indexed.size).toBe(2);
    expect(indexed.get("m1")).toEqual([r1, r3]);
    expect(indexed.get("m2")).toEqual([r2]);
    expect(indexed.get("m3")).toBeUndefined();
  });
});

describe("kinReactionChipsForMessage", () => {
  it("emits chips in canonical KIN_REACTION_EMOJI order with counts, mine, and VoiceOver labels", () => {
    const reactions: ReadonlyArray<KinReaction> = [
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

    const indexed = indexKinReactionsByMessage(reactions);
    const chips = kinReactionChipsForMessage(indexed.get("m1"), "me", names);

    expect(chips).toEqual([
      { emoji: "👍", count: 1, mine: true, label: "thumbs up, 1, you" },
      { emoji: "❤️", count: 3, mine: true, label: "heart, 3, you and Ada and Ben" },
      { emoji: "💯", count: 1, mine: false, label: "hundred, 1, Ben" },
    ]);
    expect(chips.map((chip) => chip.emoji)).toEqual(
      KIN_REACTION_EMOJI.filter((emoji) => emoji === "👍" || emoji === "❤️" || emoji === "💯"),
    );
  });

  it("ignores null names in labels while preserving counts and handles null viewerMemberId", () => {
    const reactions = [
      makeReaction("m1", "u1", "👍"),
      makeReaction("m1", "u2", "👍"),
      makeReaction("m1", "u3", "👍"),
    ];
    const nameOf = (memberId: string) => (memberId === "u2" ? "Ada" : null);

    expect(kinReactionChipsForMessage(reactions, "u1", nameOf)).toEqual([
      { emoji: "👍", count: 3, mine: true, label: "thumbs up, 3, you and Ada" },
    ]);
    expect(kinReactionChipsForMessage(reactions, null, () => null)).toEqual([
      { emoji: "👍", count: 3, mine: false, label: "thumbs up, 3" },
    ]);
  });

  it("reuses a frozen empty array when a message has no active reactions", () => {
    const withdrawn = [makeReaction("m1", "u1", "👍", "2026-01-01T00:05:00.000Z")];

    const fromUndefined = kinReactionChipsForMessage(undefined, "me");
    const fromEmpty = kinReactionChipsForMessage([], "me");
    const fromWithdrawn = kinReactionChipsForMessage(withdrawn, "me");

    expect(fromUndefined).toEqual([]);
    expect(Object.isFrozen(fromUndefined)).toBe(true);
    expect(fromEmpty).toBe(fromUndefined);
    expect(fromWithdrawn).toBe(fromUndefined);
  });
});
