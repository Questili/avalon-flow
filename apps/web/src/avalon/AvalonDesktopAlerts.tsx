import { useAtomSet } from "@effect/atom-react";
import {
  AVALON_MESSAGE_ALERTS,
  avalonDesktopNoticeDestination,
  avalonNoticeAction,
} from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, type AvalonOrgId, type AvalonDesktopNotice } from "@t3tools/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import { playNotificationSound } from "../threadNotifications";
import { avalonClient } from "./avalonClient";
import { hasDesktopWindowChrome, revealAvalonDesktopWindow } from "./avalonDesktopWindow";
import { avalonMessageHeardAtom, lookingAtAvalon, openDestination } from "./AvalonNotifications";
import { keepAvalonAlert, avalonAlertTag } from "./avalonSystemAlerts";
import { useAvalonHost, useAvalonHostAt } from "./useAvalonHost";

export function AvalonDesktopAlerts() {
  const routeEnvironment = useParams({ strict: false }).environmentId;
  const host = useAvalonHost();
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

type NoticeMode = Parameters<typeof avalonNoticeAction>[1]["mode"];

function HostDesktopNotices({
  environmentId,
  mode,
}: {
  readonly environmentId: EnvironmentId;
  readonly mode: NoticeMode;
}) {
  const host = useAvalonHostAt(environmentId);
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
  readonly orgId: AvalonOrgId;
  readonly mode: NoticeMode;
}) {
  const navigate = useNavigate();
  const onScreenChatId = useParams({ strict: false }).chatId ?? null;
  const setHeard = useAtomSet(avalonMessageHeardAtom);
  const onNotice = useEffectEvent((notice: AvalonDesktopNotice) =>
    show(notice, environmentId, mode, onScreenChatId, navigate, setHeard),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the host notice stream and raises OS/in-app notifications
  useEffect(
    () =>
      avalonClient.subscribeDesktopNotices(environmentId, { orgId }, (notice) => onNotice(notice)),
    [environmentId, orgId],
  );
  return null;
}

function show(
  notice: AvalonDesktopNotice,
  environmentId: EnvironmentId,
  mode: NoticeMode,
  onScreenChatId: string | null,
  navigate: ReturnType<typeof useNavigate>,
  setHeard: (heard: boolean) => void,
): void {
  const action = avalonNoticeAction(notice, { looking: lookingAtAvalon(), mode, onScreenChatId });
  if (action.kind === "none") return;
  setHeard(true);
  const open = () => {
    const destination = avalonDesktopNoticeDestination(notice);
    if (destination !== null)
      void openDestination(navigate, { environmentId, orgId: notice.data.orgId }, destination);
  };
  if (action.kind === "inApp") {
    const id = toastManager.add({
      type: "info",
      title: notice.title,
      // Four lines, as a phone's banner shows the same message.
      description: <span className="line-clamp-4">{notice.body}</span>,
      actionProps: {
        children: AVALON_MESSAGE_ALERTS.open,
        onClick: () => {
          toastManager.close(id);
          open();
        },
      },
    });
    return;
  }
  if (action.sound) void playNotificationSound("input", () => !lookingAtAvalon());
  if (
    !action.banner ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  )
    return;
  const { chatId } = notice.data;
  const alert = new Notification(notice.title, {
    body: notice.body,
    silent: true,
    ...(chatId === undefined ? {} : { tag: avalonAlertTag(environmentId, chatId) }),
  });
  if (chatId !== undefined) keepAvalonAlert(environmentId, chatId, alert);
  alert.onclick = () => {
    alert.close();
    void settlePromise(async () => {
      if (hasDesktopWindowChrome) await revealAvalonDesktopWindow();
      else window.focus();
      const destination = avalonDesktopNoticeDestination(notice);
      if (destination !== null)
        await openDestination(navigate, { environmentId, orgId: notice.data.orgId }, destination);
    });
  };
}
