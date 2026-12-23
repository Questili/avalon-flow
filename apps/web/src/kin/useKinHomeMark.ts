import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { useKinBellUnread } from "@t3tools/client-runtime/kin/react/useKinBell";

import { kinBell } from "./kinBellState";
import { kinInboxWaitingCountAtom } from "./kinListSwitch";
import { useKinOpenSpaceWaits } from "./useKinSidebarAttention";

/** Home's mark in the navigation: how many need this person, else whether there is news. */
export function useKinHomeMark(target: KinScreenTarget): {
  readonly count: string | null;
  readonly news: boolean;
} {
  const asks = useAtomValue(kinInboxWaitingCountAtom(target.environmentId));
  const count = kinAttentionBadge(asks + useKinOpenSpaceWaits(target).total);
  const allowed = useAtomValue(kinBell.listRead.permissionAtom(target.environmentId));
  const unread = useKinBellUnread(kinBell, allowed ? target : null);
  return { count, news: count === null && unread > 0 };
}
