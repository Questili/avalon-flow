import { kinAccessEndedCopy } from "@t3tools/client-runtime/kin/kinJoin";
import { KIN_DEAD_END } from "@t3tools/client-runtime/kin/kinScreenState";

import type { MessageResolver } from "~/i18n/messages";

const KEY = "t3code:kin:teammate";

/**
 * Remembers whether this browser was signed in as a Kin teammate, so once that session ends
 * (removed, or signed out by the owner) it says so instead of asking for a pairing token.
 */
export function rememberKinTeammate(teammate: boolean | "left") {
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

export function wasKinTeammate() {
  const was = mark();
  return was === "1" || was === "left";
}

export function leftKinTeam() {
  return mark() === "left";
}

/** Why this browser has no session: they left the team here, or their access ended. */
const kinAccessEnded = (m: MessageResolver) => {
  const copy = kinAccessEndedCopy("browser", leftKinTeam());
  return { title: m(copy.title), detail: m(copy.detail), action: m(copy.action) };
};

/** A chat or the chat list that can't open; a teammate whose session ended reads that instead. */
export function kinDeadEndCopy(tag: keyof typeof KIN_DEAD_END, m: MessageResolver) {
  return (tag === "noIdentity" || tag === "unauthorized") && wasKinTeammate()
    ? kinAccessEnded(m)
    : { title: m(KIN_DEAD_END[tag].title), detail: m(KIN_DEAD_END[tag].detail) };
}
