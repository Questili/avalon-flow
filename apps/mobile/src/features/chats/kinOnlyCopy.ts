import { msg } from "gt-react-native";

export const CONNECT_TO_TEAM = msg("Connect my computer");
export const KIN_JOIN_TEAM = msg("Join a team");
export const KIN_WATCH_HISTORY = msg("Follow-ups and watch history");

/** What the owner reads at a dead end in a Kin-only app, where there are no environments to manage. */
export const KIN_ONLY_NO_HOST = {
  title: "Avalon Flow isn't on that computer",
  detail:
    "This phone is connected to a computer that doesn't run Avalon Flow. Connect it to the one that does.",
  actionLabel: CONNECT_TO_TEAM,
} as const;

/** Computers are saved on this phone but none answers, as after signing out of the one that does. */
export const KIN_ONLY_UNREACHABLE = {
  title: "Can't reach your Avalon Flow",
  detail:
    "No computer this phone knows is answering. If you signed out, connect to your Avalon Flow again.",
  actionLabel: CONNECT_TO_TEAM,
} as const;

/** A teammate's phone with no answer from their team's Kin; after signing out, the way back in. */
export const KIN_TEAMMATE_UNREACHABLE = {
  title: "Can't reach your team's Avalon Flow",
  detail:
    "Your chats come back when it answers. If you signed out, ask your team for a new join link.",
  actionLabel: "Join with a new link",
} as const;

/** A teammate's phone connected to a computer that doesn't run Kin. */
export const KIN_TEAMMATE_NO_HOST = {
  title: "Avalon Flow isn't on that computer",
  detail: "Ask your team whether your Avalon Flow moved, and for a new join link if it did.",
} as const;

export const KIN_ONLY_UNPAIRED = {
  title: "This phone isn't connected to that Avalon Flow",
  detail: "Connect it to your Avalon Flow to open this chat.",
  actionLabel: CONNECT_TO_TEAM,
} as const;

export const KIN_ONLY_UNAUTHORIZED = {
  title: "This phone can't read your chats",
  detail: "Connect it again from the computer that runs your Avalon Flow.",
} as const;

/**
 * The owner's phone whose sign-in its Avalon Flow ended. The phone can't tell a lapse from a
 * deliberate sign-out, and only the first comes back with an ordinary link (docs/kin/auth.md).
 */
export const KIN_SIGNED_OUT = {
  title: msg("This phone was signed out"),
  detail: msg(
    "Your Avalon Flow ended this phone's sign-in. If it went unused for 30 days, sign in again with a new pairing link from the computer that runs it. If someone signed it out on purpose, ask the owner to let this phone back in from Settings first; then a new link works.",
  ),
  action: msg("Sign in again"),
} as const;
