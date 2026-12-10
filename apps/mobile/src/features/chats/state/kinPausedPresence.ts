import type { KinChatScreenState } from "@t3tools/client-runtime/kin/kinChatFeed";
import type { KinPresence } from "@t3tools/contracts";

/** What is stopped right now: the company switch, what it couldn't stop, and agents paused alone. */
export interface KinPauseNow {
  readonly orgPaused: boolean;
  readonly stillRunning: ReadonlyArray<string>;
  readonly pausedAgents: ReadonlySet<string>;
}

/**
 * The working lines a chat may show while something is stopped. A message waiting for a paused
 * agent is not work under way, so its queue line ("Catching up") goes: the chat's stop line says
 * the message waits. A turn the pause let finish, or couldn't stop, keeps its line.
 */
export function kinPresenceWhilePaused(
  presence: ReadonlyArray<KinPresence>,
  pause: KinPauseNow | null,
): ReadonlyArray<KinPresence> {
  if (pause === null || (!pause.orgPaused && pause.pausedAgents.size === 0)) return presence;
  const shown = presence.filter((line) => {
    if (pause.orgPaused) return line.wakeupId !== null && pause.stillRunning.includes(line.agentId);
    return line.wakeupId !== null || !pause.pausedAgents.has(line.agentId);
  });
  return shown.length === presence.length ? presence : shown;
}

/** A chat's screen state with only the working lines it may show while something is stopped. */
export function kinChatStateWhilePaused(
  state: KinChatScreenState,
  pause: KinPauseNow | null,
): KinChatScreenState {
  if (state._tag !== "ready") return state;
  const presence = kinPresenceWhilePaused(state.chat.value.presence, pause);
  return presence === state.chat.value.presence
    ? state
    : { ...state, chat: { ...state.chat, value: { ...state.chat.value, presence } } };
}
