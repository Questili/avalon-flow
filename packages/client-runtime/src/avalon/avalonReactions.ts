import {
  AVALON_REACTION_EMOJI,
  type AvalonChatMember,
  type AvalonMessage,
  type AvalonReaction,
  type AvalonReactionEmoji,
} from "@t3tools/contracts/avalonChat";

/** A reaction chip's spoken action, after its label. */
export const AVALON_REACTION_COPY = { remove: "Remove your reaction", add: "Add yours" } as const;

/** Spoken names, so VoiceOver reads "thumbs up" rather than the glyph's codepoint. */
export const AVALON_REACTION_NAMES: Readonly<Record<AvalonReactionEmoji, string>> = {
  "👍": "thumbs up",
  "✅": "check mark",
  "👎": "thumbs down",
  "❌": "cross mark",
  "❤️": "heart",
  "👀": "eyes",
  "😂": "laughing",
  "🎉": "party",
  "😮": "surprised",
  "🔥": "fire",
  "🙏": "thank you",
  "😢": "sad",
  "💯": "hundred",
};

/** The long-press sheet's reactions, in its two rows; ✅ and ❌ stay reachable as chips. */
export const AVALON_PICKER_REACTIONS = [
  "👍",
  "👎",
  "❤️",
  "😂",
  "🎉",
  "😮",
  "🔥",
  "👀",
  "🙏",
  "😢",
  "💯",
] as const satisfies ReadonlyArray<AvalonReactionEmoji>;

/** The long-press sheet's first row; "More" opens the rest. */
export const AVALON_QUICK_REACTIONS = AVALON_PICKER_REACTIONS.slice(0, 5);

const reactionKey = (reaction: Pick<AvalonReaction, "messageId" | "memberId" | "emoji">) =>
  `${reaction.messageId}|${reaction.memberId}|${reaction.emoji}`;

/** Applies one stream `reaction` event: a withdrawn one (`removedAt` set) drops out. */
export function applyAvalonReaction(
  current: ReadonlyArray<AvalonReaction>,
  reaction: AvalonReaction,
): ReadonlyArray<AvalonReaction> {
  const key = reactionKey(reaction);
  const index = current.findIndex((held) => reactionKey(held) === key);
  if (reaction.removedAt !== null) {
    if (index === -1) return current;
    // A late removal of an older copy must not drop a newer re-add.
    if (current[index]!.createdAt > reaction.createdAt) return current;
    return current.filter((_, at) => at !== index);
  }
  if (index === -1) return [...current, reaction];
  if (current[index]!.createdAt >= reaction.createdAt) return current;
  const next = current.slice();
  next[index] = reaction;
  return next;
}

/** Adds a history page's reactions; the held copy of the same reaction wins. */
export function mergeAvalonReactions(
  current: ReadonlyArray<AvalonReaction>,
  incoming: ReadonlyArray<AvalonReaction>,
): ReadonlyArray<AvalonReaction> {
  if (incoming.length === 0) return current;
  const held = new Set(current.map(reactionKey));
  const added = incoming.filter((reaction) => !held.has(reactionKey(reaction)));
  return added.length === 0 ? current : [...current, ...added];
}

export interface AvalonReactionChip {
  readonly emoji: AvalonReactionEmoji;
  readonly count: number;
  /** The viewer reacted with this emoji: tapping the chip withdraws it. */
  readonly mine: boolean;
  /** Read as one VoiceOver element, for example "thumbs up, 2, including you". */
  readonly label: string;
}

const EMPTY_REACTION_CHIPS: ReadonlyArray<AvalonReactionChip> = Object.freeze([]);

/** Indexes chat members by member id in one pass, keeping the first entry for duplicate ids. */
export function indexAvalonMembersById(
  members: ReadonlyArray<AvalonChatMember>,
): ReadonlyMap<string, AvalonChatMember> {
  const byId = new Map<string, AvalonChatMember>();
  for (const member of members) {
    if (!byId.has(member.memberId)) byId.set(member.memberId, member);
  }
  return byId;
}

/** Groups active reactions by message id in one pass, dropping withdrawn entries. */
export function indexAvalonReactionsByMessage(
  reactions: ReadonlyArray<AvalonReaction>,
): ReadonlyMap<string, ReadonlyArray<AvalonReaction>> {
  const byMessage = new Map<string, Array<AvalonReaction>>();
  for (const reaction of reactions) {
    if (reaction.removedAt !== null) continue;
    const list = byMessage.get(reaction.messageId);
    if (list === undefined) {
      byMessage.set(reaction.messageId, [reaction]);
    } else {
      list.push(reaction);
    }
  }
  return byMessage;
}

/** One chip per emoji on one message's reactions, in the picker's order. */
export function avalonReactionChipsForMessage(
  reactions: ReadonlyArray<AvalonReaction> | undefined,
  viewerMemberId: string | null,
  /** Who reacted, for the label; the lead's own reaction reads "Lead". */
  nameOf: (memberId: string) => string | null = () => null,
): ReadonlyArray<AvalonReactionChip> {
  if (reactions === undefined || reactions.length === 0) return EMPTY_REACTION_CHIPS;
  const byEmoji = new Map<AvalonReactionEmoji, Array<AvalonReaction>>();
  for (const reaction of reactions) {
    if (reaction.removedAt !== null) continue;
    const list = byEmoji.get(reaction.emoji);
    if (list === undefined) {
      byEmoji.set(reaction.emoji, [reaction]);
    } else {
      list.push(reaction);
    }
  }
  if (byEmoji.size === 0) return EMPTY_REACTION_CHIPS;
  const chips: Array<AvalonReactionChip> = [];
  for (const emoji of AVALON_REACTION_EMOJI) {
    const by = byEmoji.get(emoji);
    if (by === undefined) continue;
    let mine = false;
    const others: Array<string> = [];
    for (const reaction of by) {
      if (viewerMemberId !== null && reaction.memberId === viewerMemberId) {
        mine = true;
      } else {
        const name = nameOf(reaction.memberId);
        if (name !== null) others.push(name);
      }
    }
    const who = mine ? ["you", ...others] : others;
    chips.push({
      emoji,
      count: by.length,
      mine,
      label: `${AVALON_REACTION_NAMES[emoji]}, ${by.length}${who.length > 0 ? `, ${who.join(" and ")}` : ""}`,
    });
  }
  return chips.length === 0 ? EMPTY_REACTION_CHIPS : chips;
}

/**
 * What a tap or picker choice sends. The host keeps one reaction per person per message, so a
 * new emoji replaces the viewer's and their current one again removes it.
 */
export const avalonReactionToggle = (
  chips: ReadonlyArray<AvalonReactionChip>,
  messageId: AvalonMessage["messageId"],
  emoji: AvalonReactionEmoji,
) => ({ messageId, emoji, on: !chips.some((chip) => chip.emoji === emoji && chip.mine) });

/** The viewer's member id in the chat, for spotting their own reactions. */
export const avalonViewerMemberId = (
  members: ReadonlyArray<AvalonChatMember>,
  personId: string | null,
): string | null =>
  personId === null
    ? null
    : (members.find(
        (member) =>
          member.leftAt === null &&
          member.principal._tag === "person" &&
          member.principal.personId === personId,
      )?.memberId ?? null);
