import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { useAvalonBellUnread } from "@t3tools/client-runtime/avalon/react/useAvalonBell";

import { avalonBell } from "./avalonBellState";
import { avalonInboxWaitingCountAtom } from "./avalonListSwitch";
import { useAvalonOpenSpaceWaits } from "./useAvalonSidebarAttention";

/**
 * Home's mark in the navigation: how many need this person, else whether there is news. When part of
 * what needs them couldn't be read, what is known shows as a dot, never as too low a number.
 */
export function useAvalonHomeMark(target: AvalonScreenTarget): {
  readonly count: string | null;
  readonly news: boolean;
} {
  const asks = useAtomValue(avalonInboxWaitingCountAtom(target.environmentId));
  const spaceWaits = useAvalonOpenSpaceWaits(target);
  const count = spaceWaits.failed ? null : avalonAttentionBadge(asks + spaceWaits.total);
  const allowed = useAtomValue(avalonBell.listRead.permissionAtom(target.environmentId));
  const unread = useAvalonBellUnread(avalonBell, allowed ? target : null);
  return { count, news: count === null && (unread > 0 || asks > 0) };
}
