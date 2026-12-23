import { useAtomSet } from "@effect/atom-react";
import { KIN_MESSAGE_ALERTS, kinNoticeAction } from "@t3tools/client-runtime/kin/kinMessageAlerts";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, type KinOrgId, type KinDesktopNotice } from "@t3tools/contracts";
import { useParams } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import { playNotificationSound } from "../threadNotifications";
import { useKinOpenNotice } from "./useKinOpenNotice";
import { kinClient } from "./kinClient";
import { hasDesktopWindowChrome, revealKinDesktopWindow } from "./kinDesktopWindow";
import { kinMessageHeardAtom, lookingAtKin } from "./KinNotifications";
import { keepKinAlert, keepKinBellAlert, kinAlertTag } from "./kinSystemAlerts";
import { useKinHost, useKinHostAt } from "./useKinHost";

export function KinDesktopAlerts() {
  const routeEnvironment = useParams({ strict: false }).environmentId;
  const host = useKinHost();
  const environmentId =
    routeEnvironment !== undefined
      ? EnvironmentId.make(routeEnvironment)
      : host._tag === "host"
        ? host.environmentId
        : undefined;
  const mode = useClientSettings((settings) => settings.notificationMode);
  if (environmentId === undefined || mode === "off") return null;
  return <HostDesktopNotices key={environmentId} environmentId={environmentId} mode={mode} />;
}

type NoticeMode = Parameters<typeof kinNoticeAction>[1]["mode"];

function HostDesktopNotices({
  environmentId,
  mode,
}: {
  readonly environmentId: EnvironmentId;
  readonly mode: NoticeMode;
}) {
  const host = useKinHostAt(environmentId);
  if (host._tag !== "host" || host.probe._tag !== "ready") return null;
  return host.probe.orgs.me.map(({ orgId }) => (
    <OrgDesktopNotices key={orgId} environmentId={environmentId} orgId={orgId} mode={mode} />
  ));
}

function OrgDesktopNotices({
  environmentId,
  orgId,
  mode,
}: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly mode: NoticeMode;
}) {
  const openNotice = useKinOpenNotice(environmentId);
  const onScreenChatId = useParams({ strict: false }).chatId ?? null;
  const setHeard = useAtomSet(kinMessageHeardAtom);
  const onNotice = useEffectEvent((notice: KinDesktopNotice) =>
    show(notice, environmentId, mode, onScreenChatId, openNotice, setHeard),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the host notice stream and raises OS/in-app notifications
  useEffect(
    () => kinClient.subscribeDesktopNotices(environmentId, { orgId }, (notice) => onNotice(notice)),
    [environmentId, orgId],
  );
  return null;
}

function show(
  notice: KinDesktopNotice,
  environmentId: EnvironmentId,
  mode: NoticeMode,
  onScreenChatId: string | null,
  openNotice: ReturnType<typeof useKinOpenNotice>,
  setHeard: (heard: boolean) => void,
): void {
  const action = kinNoticeAction(notice, { looking: lookingAtKin(), mode, onScreenChatId });
  if (action.kind === "none") return;
  setHeard(true);
  if (action.kind === "inApp") {
    const id = toastManager.add({
      type: "info",
      title: notice.title,
      // Four lines, as a phone's banner shows the same message.
      description: <span className="line-clamp-4">{notice.body}</span>,
      actionProps: {
        children: KIN_MESSAGE_ALERTS.open,
        onClick: () => {
          toastManager.close(id);
          openNotice(notice);
        },
      },
    });
    return;
  }
  if (action.sound) void playNotificationSound("input", () => !lookingAtKin());
  if (
    !action.banner ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  )
    return;
  const { chatId, landing } = notice.data;
  const bell = landing?._tag === "bell";
  const about = bell ? "bell" : chatId;
  const alert = new Notification(notice.title, {
    body: notice.body,
    silent: true,
    ...(about === undefined ? {} : { tag: kinAlertTag(environmentId, about) }),
  });
  if (bell) keepKinBellAlert(environmentId, alert);
  else if (chatId !== undefined) keepKinAlert(environmentId, chatId, alert);
  alert.onclick = () => {
    alert.close();
    void settlePromise(async () => {
      if (hasDesktopWindowChrome) await revealKinDesktopWindow();
      else window.focus();
      openNotice(notice);
    });
  };
}
