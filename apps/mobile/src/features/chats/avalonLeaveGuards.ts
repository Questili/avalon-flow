import type { AvalonInviteLiveState } from "@t3tools/client-runtime/avalon/avalonTeam";

/**
 * Pure control and guard state for `AvalonRecoverScreen`.
 * Ensures only a single `Continue` button renders once a code is spent, and guards leaving
 * with an accurate warning rather than a generic form-discard prompt.
 */
export function avalonRecoverControls(input: {
  readonly redeemed: boolean;
  readonly busy: boolean;
}) {
  return {
    showAppBarConfirm: !input.redeemed,
    showBodyContinue: input.redeemed,
    guardLeave: input.redeemed || input.busy,
    leaveWarning: input.redeemed ? ("spent" as const) : input.busy ? ("checking" as const) : null,
  };
}

/** Where `AvalonRecoverScreen` navigates after pairing finishes. */
export function avalonRecoverAfterPair(input: {
  readonly isHome: boolean;
  readonly canGoBack: boolean;
}) {
  if (input.isHome) return input.canGoBack ? ("popToTop" as const) : ("replaceHome" as const);
  return input.canGoBack ? ("leaveSettings" as const) : ("replaceHome" as const);
}

/** Whether a newly generated invite link on screen still needs a leave warning. */
export function avalonInviteLinkUnsaved(input: {
  readonly liveState: AvalonInviteLiveState;
  readonly hasConnection: boolean;
  readonly copied: boolean;
  readonly shared: boolean;
}) {
  return input.liveState === "waiting" && input.hasConnection && !input.copied && !input.shared;
}

/**
 * Whether a completed `Share.share` result confirms the user shared a one-time secret.
 * On Android, React Native always resolves with `sharedAction` even when dismissed, so only Copy
 * releases the unsaved-secret guard on Android.
 */
export function avalonShareConfirmsSave(input: {
  readonly platformOs: string;
  readonly action: string | undefined;
  readonly dismissedAction: string;
}) {
  return input.platformOs !== "android" && input.action !== input.dismissedAction;
}
