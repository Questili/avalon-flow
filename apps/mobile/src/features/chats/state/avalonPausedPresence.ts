import type { AvalonChatScreenState } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import type {
  AvalonAgentId,
  AvalonChatSummary,
  AvalonPresence,
} from "@t3tools/contracts/avalonChat";

/** What is stopped right now: the company switch, what it couldn't stop, and agents paused alone. */
export interface AvalonPauseNow {
  readonly orgPaused: boolean;
  readonly stillRunning: ReadonlyArray<string>;
  readonly pausedAgents: ReadonlySet<string>;
}

/**
 * The working lines a chat may show while something is stopped. A host's own "paused" line
 * ("Waiting until it's resumed") is true and stays. An older host's queue line for a message that
 * waits ("Catching up") is not work under way, so it goes; the chat's stop or paused line says the
 * message waits. A turn the pause let finish, or couldn't stop, keeps its line.
 */
export function avalonPresenceWhilePaused(
  presence: ReadonlyArray<AvalonPresence>,
  pause: AvalonPauseNow | null,
): ReadonlyArray<AvalonPresence> {
  if (pause === null || (!pause.orgPaused && pause.pausedAgents.size === 0)) return presence;
  const shown = presence.filter((line) => {
    if (line.state === "paused") return true;
    if (pause.orgPaused) return line.wakeupId !== null && pause.stillRunning.includes(line.agentId);
    return line.wakeupId !== null || !pause.pausedAgents.has(line.agentId);
  });
  return shown.length === presence.length ? presence : shown;
}

/** A chat's screen state with only the working lines it may show while something is stopped. */
export function avalonChatStateWhilePaused(
  state: AvalonChatScreenState,
  pause: AvalonPauseNow | null,
): AvalonChatScreenState {
  if (state._tag !== "ready") return state;
  const presence = avalonPresenceWhilePaused(state.chat.value.presence, pause);
  return presence === state.chat.value.presence
    ? state
    : { ...state, chat: { ...state.chat, value: { ...state.chat.value, presence } } };
}

/**
 * Which agent a direct chat's paused line names, or null for none: a group, a company stop (it
 * has its own line), an agent that isn't paused, or one whose name isn't known yet.
 */
export function avalonPausedLineAgent(input: {
  readonly summary: Pick<AvalonChatSummary, "kind" | "members"> | undefined;
  readonly pause: AvalonPauseNow | null;
  readonly name: string | null;
}): { readonly agentId: AvalonAgentId; readonly name: string } | null {
  const { summary, pause, name } = input;
  if (summary?.kind !== "direct" || pause === null || pause.orgPaused || name === null) return null;
  const agent = summary.members.find(
    (member) => member.leftAt === null && member.principal._tag === "agent",
  );
  if (agent?.principal._tag !== "agent" || !pause.pausedAgents.has(agent.principal.agentId))
    return null;
  return { agentId: agent.principal.agentId, name };
}
