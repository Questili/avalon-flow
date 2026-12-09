import { KIN_REACTION_EMOJI, type KinReaction, type KinReactionEmoji } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  indexKinReactionsByMessage,
  kinReactionChips,
  kinReactionChipsForMessage,
} from "./kinReactions.ts";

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

describe("kinReactionChipsForMessage and kinReactionChips", () => {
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
    const fromIndexed = kinReactionChipsForMessage(indexed.get("m1"), "me", names);
    const fromScan = kinReactionChips(reactions, "m1", "me", names);

    const expected = [
      { emoji: "👍", count: 1, mine: true, label: "thumbs up, 1, you" },
      { emoji: "❤️", count: 3, mine: true, label: "heart, 3, you and Ada and Ben" },
      { emoji: "💯", count: 1, mine: false, label: "hundred, 1, Ben" },
    ];
    expect(fromIndexed).toEqual(expected);
    expect(fromScan).toEqual(expected);
    expect(fromIndexed.map((chip) => chip.emoji)).toEqual(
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
    const fromScanEmpty = kinReactionChips([], "m1", "me");
    const fromScanMissing = kinReactionChips(withdrawn, "m1", "me");

    expect(fromUndefined).toEqual([]);
    expect(Object.isFrozen(fromUndefined)).toBe(true);
    expect(fromEmpty).toBe(fromUndefined);
    expect(fromWithdrawn).toBe(fromUndefined);
    expect(fromScanEmpty).toBe(fromUndefined);
    expect(fromScanMissing).toBe(fromUndefined);
  });

  it("matches baseline chip output on a 500-message, 500-reaction, 50-member feed", () => {
    const messageCount = 500;
    const reactionCount = 500;
    const memberCount = 50;

    const members = Array.from({ length: memberCount }, (_, index) => ({
      memberId: `member-${index}`,
      name: `Member ${index}`,
    }));
    const reactions: Array<KinReaction> = Array.from({ length: reactionCount }, (_, index) =>
      makeReaction(
        `msg-${index % messageCount}`,
        `member-${index % memberCount}`,
        KIN_REACTION_EMOJI[index % KIN_REACTION_EMOJI.length]!,
        index % 17 === 0 ? "2026-01-01T00:05:00.000Z" : null,
      ),
    );
    const messageIds = Array.from({ length: messageCount }, (_, index) => `msg-${index}`);
    const viewerMemberId = "member-0";

    const linearNameOf = (memberId: string) =>
      members.find((member) => member.memberId === memberId)?.name ?? null;
    const membersById = new Map(members.map((member) => [member.memberId, member]));
    const indexedNameOf = (memberId: string) => membersById.get(memberId)?.name ?? null;

    const indexedReactions = indexKinReactionsByMessage(reactions);

    const baseline = messageIds.map((messageId) =>
      kinReactionChips(reactions, messageId, viewerMemberId, linearNameOf),
    );
    const optimized = messageIds.map((messageId) =>
      kinReactionChipsForMessage(indexedReactions.get(messageId), viewerMemberId, indexedNameOf),
    );

    expect(optimized).toEqual(baseline);
  });
});
