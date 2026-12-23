import { kinDesktopNoticeDestination } from "@t3tools/client-runtime/kin/kinMessageAlerts";
import type { EnvironmentId, KinDesktopNotice } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";

import { openKinBellTarget } from "./kinBellState";
import { openDestination } from "./KinNotifications";

/** Opens what an alert is about: its one thing, its chat, or Home when it told several. */
export function useKinOpenNotice(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const { history } = useRouter();
  return (notice: KinDesktopNotice) => {
    const where = { environmentId, orgId: notice.data.orgId };
    const destination = kinDesktopNoticeDestination(notice);
    if (destination === null) return;
    if (destination._tag !== "bell") return void openDestination(navigate, where, destination);
    if (destination.to !== undefined)
      return openKinBellTarget({ navigate, history }, where, destination.to);
    void navigate({ to: "/kin/$environmentId/$orgId", params: where });
  };
}
