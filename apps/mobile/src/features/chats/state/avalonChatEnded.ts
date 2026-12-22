import type { AvalonChatScreenState } from "@t3tools/client-runtime/avalon/avalonChatFeed";

/**
 * Whether a chat draws its messages and composer: only while loaded and while its company still
 * has this phone's session. Once that session ends, even a chat already on screen shows the
 * ended message instead, so nothing of the company stays readable or can be typed into.
 */
export const avalonChatFeedShown = (state: AvalonChatScreenState, ended: boolean): boolean =>
  state._tag === "ready" && !ended;
