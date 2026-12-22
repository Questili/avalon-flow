import { avalonAccessEndedCopy } from "@t3tools/client-runtime/avalon/avalonJoin";
import { AVALON_DEAD_END } from "@t3tools/client-runtime/avalon/avalonScreenState";

import type { MessageResolver } from "~/i18n/messages";

const KEY = "t3code:avalon:teammate";

/**
 * Remembers whether this browser was signed in as an Avalon teammate, so once that session ends
 * (removed, or signed out by the owner) it says so instead of asking for a pairing token.
 */
export function rememberAvalonTeammate(teammate: boolean | "left") {
  try {
    if (teammate !== false) window.localStorage.setItem(KEY, teammate === "left" ? "left" : "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage off: the pairing page is the fallback.
  }
}

function mark() {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function wasAvalonTeammate() {
  const was = mark();
  return was === "1" || was === "left";
}

export function leftAvalonTeam() {
  return mark() === "left";
}

/** Why this browser has no session: they left the team here, or their access ended. */
const avalonAccessEnded = (m: MessageResolver) => {
  const copy = avalonAccessEndedCopy("browser", leftAvalonTeam());
  return { title: m(copy.title), detail: m(copy.detail), action: m(copy.action) };
};

/** A chat or the chat list that can't open; a teammate whose session ended reads that instead. */
export function avalonDeadEndCopy(tag: keyof typeof AVALON_DEAD_END, m: MessageResolver) {
  return (tag === "noIdentity" || tag === "unauthorized") && wasAvalonTeammate()
    ? avalonAccessEnded(m)
    : { title: m(AVALON_DEAD_END[tag].title), detail: m(AVALON_DEAD_END[tag].detail) };
}
