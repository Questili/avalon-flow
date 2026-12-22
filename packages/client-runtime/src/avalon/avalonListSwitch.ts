import type { AvalonHost } from "./avalonHost.ts";
import { selectAvalonInboxView, type AvalonInboxState } from "./avalonInboxModel.ts";
import type { AvalonAppShell } from "./avalonJoin.ts";

/** The two lists a client shows: T3's coding threads, or Avalon. */
export type AvalonList = "threads" | "avalon";

/**
 * Whether the phone's Home is Avalon. Avalon stays non-coding, so a device with an Avalon host is Avalon's
 * whatever it showed last; a host still being looked for keeps the one this device saved.
 */
export function avalonPhoneHome(input: {
  readonly avalonOnly: boolean;
  readonly shell: AvalonAppShell;
  readonly host: AvalonHost["_tag"];
  /** Whether this device saved an Avalon host; null while that is still being read. */
  readonly savedHost: boolean | null;
}): "loading" | "avalon" | "coding" {
  if (input.shell === "loading") return "loading";
  if (input.avalonOnly || input.shell === "chatOnly" || input.host === "host") return "avalon";
  if (input.host === "none") return "coding";
  if (input.savedHost === null) return "loading";
  return input.savedHost ? "avalon" : "coding";
}

/**
 * Runs `avalon` while Avalon is the phone's Home and `coding` while the coding workspace is, swapping
 * when Home changes. Nothing runs until Home is known.
 */
export function installForPhoneHome(
  subscribe: (onHome: (home: ReturnType<typeof avalonPhoneHome>) => void) => () => void,
  installs: { readonly avalon: () => () => void; readonly coding: () => () => void },
): () => void {
  let running: { readonly home: "avalon" | "coding"; readonly stop: () => void } | null = null;
  const unsubscribe = subscribe((home) => {
    if (home === "loading" || home === running?.home) return;
    running?.stop();
    running = { home, stop: installs[home]() };
  });
  return () => {
    unsubscribe();
    running?.stop();
    running = null;
  };
}

/** What a list holds for the viewer. */
export interface AvalonListAttention {
  readonly waiting: boolean;
  readonly unread: boolean;
}

export const NO_AVALON_LIST_ATTENTION: AvalonListAttention = { waiting: false, unread: false };

export function avalonInboxAttention(inbox: AvalonInboxState | null): AvalonListAttention {
  if (inbox === null) return NO_AVALON_LIST_ATTENTION;
  const view = selectAvalonInboxView(inbox);
  return { waiting: view.waitingCount > 0, unread: view.unreadCount > 0 };
}

export type AvalonSwitcherDot = "waiting" | "unread" | null;

/** The dot on the way into Avalon from the coding threads; waiting on you outranks unread. */
export function avalonSwitcherDot(avalon: AvalonListAttention): AvalonSwitcherDot {
  if (avalon.waiting) return "waiting";
  return avalon.unread ? "unread" : null;
}

const DOT_SUFFIX = { waiting: ", something is waiting on you", unread: ", unread" } as const;

const AVALON_SWITCH_TITLE = "Switch to Avalon Flow chats";

export function avalonSwitcherLabel(dot: AvalonSwitcherDot): {
  readonly title: string;
  readonly accessibilityLabel: string;
} {
  return {
    title: AVALON_SWITCH_TITLE,
    accessibilityLabel: dot === null ? AVALON_SWITCH_TITLE : AVALON_SWITCH_TITLE + DOT_SUFFIX[dot],
  };
}
