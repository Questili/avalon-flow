import { useAtomSet } from "@effect/atom-react";
import { kinDesktopNoticeDestination } from "@t3tools/client-runtime/kin/kinMessageAlerts";
import type { EnvironmentId, KinDesktopNotice } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";

import { useSidebar } from "../components/ui/sidebar";
import { kinBellOpenAtom, openKinBellTarget } from "./kinBellState";
import { openDestination } from "./KinNotifications";

/** Opens what an alert is about: its one thing, its chat, or the bell when it told several. */
export function useKinOpenNotice(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const { history } = useRouter();
  const { isMobile, setOpen } = useSidebar();
  const openBell = useAtomSet(kinBellOpenAtom);
  return (notice: KinDesktopNotice) => {
    const where = { environmentId, orgId: notice.data.orgId };
    const destination = kinDesktopNoticeDestination(notice);
    if (destination === null) return;
    if (destination._tag !== "bell") return void openDestination(navigate, where, destination);
    if (destination.to !== undefined)
      return openKinBellTarget({ navigate, history }, where, destination.to);
    if (isMobile) void navigate({ to: "/kin/$environmentId/$orgId", params: where });
    else setOpen(true);
    openBell(isMobile ? "chats" : "sidebar");
  };
}
