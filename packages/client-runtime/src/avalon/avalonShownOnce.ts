import { msg } from "gt-i18n";

/**
 * What Avalon Flow shows a single time: a teammate's link, a link for your own device, a coding
 * agent key, a recovery code. Every window that shows one closes by `avalonShownOnceAsk`.
 */
export type AvalonShownOnce = "invite" | "device" | "key" | "recoveryCode";

/**
 * Whether the host knows this client has the thing (`avalon.people.received`); it ends the thing if
 * it never does. `telling`: no answer yet. `waiting`: the connection is down. `gone`: the host said
 * it was too late, so it doesn't work.
 */
export type AvalonArrival = "works" | "telling" | "waiting" | "gone";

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
  waiting: msg("The connection dropped. Keep this open until it's back, or this may not work."),
  gone: msg(
    "The connection was away too long, so this doesn't work. Close this and make a new one.",
  ),
} as const;

const CLOSE_TOO_SOON = {
  title: msg("Close before this is ready to use?"),
  detail: msg("What is shown here may not work if you close it now."),
} as const;

/** What a window with something shown once says above it, or null. */
export const avalonShownOnceNotice = (arrival: AvalonArrival) =>
  arrival === "waiting" || arrival === "gone" ? AVALON_SHOWN_ONCE_COPY[arrival] : null;

/** The question before a window with something shown once closes, or null to close at once. */
export function avalonShownOnceAsk(input: {
  readonly what: AvalonShownOnce;
  /** Still to be used, and not yet copied, shared or saved. */
  readonly unsaved: boolean;
  readonly arrival: AvalonArrival;
}) {
  if (input.arrival === "gone") return null;
  if (input.arrival !== "works") return CLOSE_TOO_SOON;
  return input.unsaved ? ASKS[input.what] : null;
}
