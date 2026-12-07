import type { KinChatId, KinMemberId, KinOrgId } from "@t3tools/contracts";

/** Forward at most one `typing: true` event per person per chat in this window. */
export const TYPING_PERSON_INTERVAL_MS = 3_000;
/** Forward at most `TYPING_CHAT_MAX_PER_SEC` typing events per chat within this sliding window. */
const TYPING_CHAT_WINDOW_MS = 1_000;
export const TYPING_CHAT_MAX_PER_SEC = 2;
/** Prune stale in-memory typing state after this long without updates. */
const TYPING_TTL_MS = 6_000;
/** Batch live `reads` updates for other members at most once every 2 seconds per stream. */
export const READS_BATCH_MS = 2_000;

interface ChatTypingState {
  readonly members: Map<KinMemberId, number>;
  readonly recentEmits: Array<number>;
}

/**
 * In-memory typing rate-limiter per chat. Never persisted, never reaches the inbox stream or push,
 * and never wakes agents.
 */
export function makeTypingTracker() {
  const chats = new Map<string, ChatTypingState>();
  const keyOf = (orgId: KinOrgId, chatId: KinChatId) => `${orgId}\u0000${chatId}`;

  return {
    /**
     * Records a typing pulse or clear (`typing: false`) and returns true when the event should be
     * forwarded to other open viewers in the chat.
     */
    record(input: {
      readonly orgId: KinOrgId;
      readonly chatId: KinChatId;
      readonly memberId: KinMemberId;
      readonly typing: boolean;
      readonly now: number;
    }): boolean {
      const key = keyOf(input.orgId, input.chatId);
      let state = chats.get(key);
      if (state === undefined) {
        if (!input.typing) return false;
        state = { members: new Map(), recentEmits: [] };
        chats.set(key, state);
      }

      // Prune stale members and expired rate-limit window entries.
      for (const [memberId, lastAt] of state.members) {
        if (input.now - lastAt >= TYPING_TTL_MS) state.members.delete(memberId);
      }
      while (
        state.recentEmits.length > 0 &&
        input.now - state.recentEmits[0]! >= TYPING_CHAT_WINDOW_MS
      ) {
        state.recentEmits.shift();
      }

      const lastAt = state.members.get(input.memberId);
      if (input.typing) {
        if (lastAt !== undefined && input.now - lastAt < TYPING_PERSON_INTERVAL_MS) {
          return false;
        }
        if (state.recentEmits.length >= TYPING_CHAT_MAX_PER_SEC) {
          return false;
        }
        state.members.set(input.memberId, input.now);
        state.recentEmits.push(input.now);
        return true;
      }

      // Clearing typing: if they weren't active, nothing to clear.
      if (lastAt === undefined) {
        if (state.members.size === 0 && state.recentEmits.length === 0) chats.delete(key);
        return false;
      }
      state.members.delete(input.memberId);
      if (state.recentEmits.length >= TYPING_CHAT_MAX_PER_SEC) {
        return false;
      }
      state.recentEmits.push(input.now);
      if (state.members.size === 0 && state.recentEmits.length === 0) chats.delete(key);
      return true;
    },
  };
}
