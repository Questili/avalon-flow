import { msg } from "gt-i18n";

/** How long a milestone celebration beat holds before settling back to rest. */
export const KIN_MILESTONE_BEAT_MS = 900;

/** How long a ticked task's check pulse holds. */
export const KIN_TASK_PULSE_MS = 450;

/**
 * Shared warm milestone copy across web and mobile. Every entry is wrapped in `msg(...)` and
 * resolved through `useMessages()` (or `mFallback` in pure helpers/tests).
 */
export const KIN_MILESTONES = {
  dealWonHeadline: msg("Deal won"),
  dealWonWhatNext: msg("Nice work. Ready when you are for what comes next:"),
  dealWonBecameClient: (party: string) =>
    msg`${party} is now a client. Ready when you are for what comes next:`,
  dealWonToast: (title: string) => msg`Deal won: ${title}`,
  dealReopened: msg("Deal reopened."),
  goalReached: msg("Goal reached"),
  paidInFull: msg("Paid in full"),
  tasksClearTitle: msg("All clear for now"),
  tasksClearDetail: msg("Nothing late or due. Cards waiting on you are in Chats."),
  allClearTitle: msg("All caught up"),
  waitingClearTitle: msg("All caught up"),
  waitingClearDetail: msg(
    "Nothing is waiting on you right now. Approvals and questions from your agents show up here.",
  ),
} as const;
