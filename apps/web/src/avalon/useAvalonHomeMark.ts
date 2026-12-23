import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { useAvalonBellUnread } from "@t3tools/client-runtime/avalon/react/useAvalonBell";

import { avalonBell } from "./avalonBellState";
import { avalonInboxWaitingCountAtom } from "./avalonListSwitch";
import { useAvalonOpenSpaceWaits } from "./useAvalonSidebarAttention";

/** Home's mark in the navigation: how many need this person, else whether there is news. */
export function useAvalonHomeMark(target: AvalonScreenTarget): {
  readonly count: string | null;
  readonly news: boolean;
} {
  const asks = useAtomValue(avalonInboxWaitingCountAtom(target.environmentId));
  const count = avalonAttentionBadge(asks + useAvalonOpenSpaceWaits(target).total);
  const allowed = useAtomValue(avalonBell.listRead.permissionAtom(target.environmentId));
  const unread = useAvalonBellUnread(avalonBell, allowed ? target : null);
  return { count, news: count === null && unread > 0 };
}
