import { msg } from "gt-i18n";

/**
 * What Avalon Flow shows a single time: a teammate's link, a link for your own device, a coding
 * agent key, a recovery code. Every window that shows one closes by `avalonShownOnceAsk`.
 */
export type AvalonShownOnce = "invite" | "device" | "key" | "recoveryCode";

/**
 * Whether the host knows this client has the thing (`avalon.people.received`). `waiting`: it
 * couldn't be told yet, and ends the thing if it never is. `gone`: too late, it doesn't work.
 */
export type AvalonArrival = "works" | "waiting" | "gone";

const WONT_SHOW_AGAIN = msg("Avalon Flow won't show it again once you close this.");

const ASKS = {
  invite: { title: msg("Have you copied or shared this link?"), detail: WONT_SHOW_AGAIN },
  device: {
    title: msg("Have you used this link?"),
    detail: msg(
      "Avalon Flow won't show it again once you close this. You can make a new one any time.",
    ),
  },
  key: { title: msg("Have you copied this key?"), detail: WONT_SHOW_AGAIN },
  recoveryCode: { title: msg("Have you saved this code?"), detail: WONT_SHOW_AGAIN },
} as const satisfies Record<AvalonShownOnce, unknown>;

export const AVALON_SHOWN_ONCE_COPY = {
  keep: msg("Keep open"),
  close: msg("Close anyway"),
  waiting: msg("The connection dropped. Keep this open until it's back, or this won't work."),
  gone: msg(
    "The connection was away too long, so this doesn't work. Close this and make a new one.",
  ),
} as const;

const CLOSE_WHILE_WAITING = {
  title: msg("Close before the connection is back?"),
  detail: msg("What is shown here won't work if you close it now."),
} as const;

/** The question before a window with something shown once closes, or null to close at once. */
export function avalonShownOnceAsk(input: {
  readonly what: AvalonShownOnce;
  /** Still to be used, and not yet copied, shared or saved. */
  readonly unsaved: boolean;
  readonly arrival: AvalonArrival;
}) {
  if (input.arrival === "gone") return null;
  if (input.arrival === "waiting") return CLOSE_WHILE_WAITING;
  return input.unsaved ? ASKS[input.what] : null;
}
