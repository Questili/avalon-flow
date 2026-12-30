import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonInboxScreenWithOpen } from "@t3tools/client-runtime/avalon/avalonOpenCounts";
import type { AvalonInboxScreenState } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { avalonOpenSpaceWaitCount } from "@t3tools/client-runtime/avalon/engine/waits";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonOpenRead } from "@t3tools/contracts/avalonOpen";

/**
 * Overlaid counts for Home's Bell/Chats badges, Waiting, and Chats from the same open-stream
 * overlay (`avalonInboxScreenWithOpen`), preserving unread chat marks separately from waits.
 */
export function selectAvalonOverlaidCounts(
  state: AvalonInboxScreenState,
  orgId: AvalonOrgId | null,
  open: AvalonOpenRead | null | undefined,
): {
  readonly state: AvalonInboxScreenState;
  readonly chatsMark: number | null;
  readonly waiting: number | null;
  readonly spaceWaits: number;
  readonly totalWaiting: number;
} {
  const shown = avalonInboxScreenWithOpen(state, orgId, open);
  const view = shown._tag === "ready" ? selectAvalonInboxView(shown.inbox.value) : null;
  const spaceWaits = avalonOpenSpaceWaitCount(open);
  const waiting = view === null ? null : view.waiting.length;
  return {
    state: shown,
    chatsMark: view === null ? null : view.chatsMark,
    waiting,
    spaceWaits,
    totalWaiting: (waiting ?? 0) + spaceWaits,
  };
}
