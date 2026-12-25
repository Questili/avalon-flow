import { msg } from "gt-react-native";

export const CONNECT_TO_TEAM = msg("Enter pairing code");
export const AVALON_JOIN_TEAM = msg("Join your team");
export const AVALON_JOIN_FIELD = msg("Invite link, pairing link, or recovery code");
/** A company runs on a computer, so a phone can only point there. */
export const AVALON_START_COMPANY = msg(
  "Setting up Avalon Flow? Do it on a computer: app.avalonflow.app/download",
);

/** What the owner reads at a dead end in an Avalon-only app, where there are no environments to manage. */
export const AVALON_ONLY_NO_HOST = {
  title: "Avalon Flow isn't running at that address",
  detail:
    "This phone is connected to an address that doesn't run Avalon Flow. Enter a pairing code for your workspace.",
  actionLabel: CONNECT_TO_TEAM,
} as const;

/** Workspaces are saved on this phone but none answers, as after signing out of the live one. */
export const AVALON_ONLY_UNREACHABLE = {
  title: "Can't reach your Avalon Flow",
  detail: msg(
    "None of the workspaces saved on this phone are answering. If you signed out, connect again with a pairing link, pairing code, or recovery code.",
  ),
  actionLabel: CONNECT_TO_TEAM,
} as const;

/** A teammate's phone with no answer from their team's Avalon; after signing out, the way back in. */
export const AVALON_TEAMMATE_UNREACHABLE = {
  title: "Can't reach your team's Avalon Flow",
  detail:
    "Your chats come back when it answers. If you signed out, ask your team for a new join link.",
  actionLabel: "Join with a new link",
} as const;

/** A teammate's phone connected to an address that doesn't run Avalon. */
export const AVALON_TEAMMATE_NO_HOST = {
  title: "Avalon Flow isn't running at that address",
  detail: "Ask your team whether your Avalon Flow moved, and for a new join link if it did.",
} as const;

export const AVALON_ONLY_UNPAIRED = {
  title: "This phone isn't connected to that Avalon Flow",
  detail: "Enter a pairing code or open a join link to open this chat.",
  actionLabel: CONNECT_TO_TEAM,
} as const;

export const AVALON_ONLY_UNAUTHORIZED = {
  title: "This phone can't read your chats",
  detail: msg("Sign in again with a pairing link, pairing code, or recovery code."),
} as const;

/**
 * The owner's phone whose sign-in its Avalon Flow ended. The phone can't tell a lapse from a
 * deliberate sign-out, and only the first comes back with an ordinary link (docs/avalon/auth.md).
 */
export const AVALON_SIGNED_OUT = {
  title: msg("This phone was signed out"),
  detail: msg(
    "Sign in again with a new pairing link or a recovery code. If you signed this phone out on purpose, let it back in from Your devices on another signed-in device first.",
  ),
  action: msg("Sign in again"),
} as const;
