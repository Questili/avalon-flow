import type { AvalonChatState } from "./avalonInboxModel.ts";
import type { AvalonChatHistoryResult } from "@t3tools/contracts/avalonChat";

/** Retain the live-side anchor for subsequent jumps, not for scrolling up from the target. */
export type AvalonJumpWindow = Pick<AvalonChatHistoryResult, "jump">;
export function avalonJumpWindow(
  state: AvalonChatState & AvalonJumpWindow,
  page: AvalonChatHistoryResult,
): AvalonJumpWindow {
  const jump = page.jump ?? state.jump;
  return jump === undefined ? {} : { jump };
}
