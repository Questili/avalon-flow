import { avalonDesktopNoticeDestination } from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import type { AvalonDesktopNotice } from "@t3tools/contracts/avalonPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate, useRouter } from "@tanstack/react-router";

import { openAvalonBellTarget } from "./avalonBellState";
import { openDestination } from "./AvalonNotifications";

/** Opens what an alert is about: its one thing, its chat, or Home when it told several. */
export function useAvalonOpenNotice(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const { history } = useRouter();
  return (notice: AvalonDesktopNotice) => {
    const where = { environmentId, orgId: notice.data.orgId };
    const destination = avalonDesktopNoticeDestination(notice);
    if (destination === null) return;
    if (destination._tag !== "bell") return void openDestination(navigate, where, destination);
    if (destination.to !== undefined)
      return openAvalonBellTarget({ navigate, history }, where, destination.to);
    void navigate({ to: "/avalon/$environmentId/$orgId", params: where });
  };
}
