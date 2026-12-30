import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import {
  environmentSessionGenerationAtom,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPushTopic } from "@t3tools/contracts/avalonPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonBell, avalonClient } from "../state/avalonClient";
import { avalonHostAtom } from "../state/useAvalonHost";
import { avalonBadges } from "./avalonNativeBadge";
import { createAvalonNotificationPool } from "./avalonNotificationPool";
import {
  avalonIncomingSettled,
  avalonNotificationEnvironmentId,
  avalonSettledNotificationIds,
  avalonSuppressLocally,
} from "./avalonPushPayload";

const warn = (what: string) => (cause: unknown) => console.warn(what, cause);

/** Removes this host's delivered notifications for the chats `settled` says are done. */
export async function dismissAvalonNotifications(
  environmentId: EnvironmentId,
  settled: (chatId: AvalonChatId, orgId: AvalonOrgId) => boolean,
): Promise<void> {
  const { sessionId } = avalonSessionEnds.namespaceOf(environmentId);
  const presented = await Notifications.getPresentedNotificationsAsync();
  if (avalonSessionEnds.namespaceOf(environmentId).sessionId !== sessionId) return;
  await Promise.all(
    avalonSettledNotificationIds(presented, environmentId, settled).map((identifier) =>
      Notifications.dismissNotificationAsync(identifier),
    ),
  );
}

/**
 * A company whose access ended: its delivered notifications leave the tray, and the badge, which
 * counts the host on screen, goes when that host is this one.
 */
export async function forgetAvalonNotifications(environmentId: EnvironmentId): Promise<void> {
  try {
    const last = Notifications.getLastNotificationResponse();
    if (last && avalonNotificationEnvironmentId(last.notification) === environmentId)
      Notifications.clearLastNotificationResponse();
  } catch (cause) {
    warn("Clearing the last Avalon notification response failed")(cause);
  }
  const host = appAtomRegistry.get(avalonHostAtom);
  const resetBadge =
    Platform.OS === "ios" && (host._tag !== "host" || host.environmentId === environmentId);
  await Promise.all([
    avalonBadges?.forget(environmentId, resetBadge),
    Notifications.getPresentedNotificationsAsync().then((presented) =>
      Promise.all(
        presented
          .filter((one) => avalonNotificationEnvironmentId(one) === environmentId)
          .map((one) => Notifications.dismissNotificationAsync(one.request.identifier)),
      ),
    ),
  ]);
}

const FOREGROUND_WAIT_MS = 1_500;
const TRAY_WAIT_MS = 15_000;

/** The host's reconcile answer, or null when it fails or takes too long. */
async function askHost(
  environmentId: EnvironmentId,
  input: { readonly orgId: AvalonOrgId; readonly topics: ReadonlyArray<AvalonPushTopic> },
  delayMs: number,
) {
  let cancelLate: (() => void) | undefined;
  const late = new Promise<null>((resolve) => {
    cancelLate = scheduleAvalonBounded({ delayMs, maxRuns: 1 }, () => {
      resolve(null);
    });
  });
  const asked = runAtomCommand(
    appAtomRegistry,
    avalonClient.reconcilePush,
    { environmentId, input: { orgId: input.orgId, topics: [...input.topics] } },
    { reportFailure: false },
  ).then((result) => (result._tag === "Success" ? result.value : null));
  return Promise.race([asked, late]).finally(() => cancelLate?.());
}

/**
 * Before a push is shown in front: whether the Avalon host already settled what it is about, as
 * happens when it was held up on its way. Not an Avalon push of the current host: false, at once.
 */
export async function avalonPushSettledNow(notification: unknown): Promise<boolean> {
  return avalonSuppressLocally(notification) || avalonTopicSettledNow(notification);
}

export async function avalonTopicSettledNow(notification: unknown): Promise<boolean> {
  const host = appAtomRegistry.get(avalonHostAtom);
  if (host._tag !== "host") return false;
  const { sessionId } = avalonSessionEnds.namespaceOf(host.environmentId);
  const settled = await avalonIncomingSettled(notification, host.environmentId, (input) =>
    askHost(host.environmentId, input, FOREGROUND_WAIT_MS),
  ).catch(() => false);
  return (
    settled ||
    (avalonSessionEnds.namespaceOf(host.environmentId).sessionId !== sessionId &&
      avalonNotificationEnvironmentId(notification) === host.environmentId)
  );
}

export function installAvalonNotificationSync(): () => void {
  let session: {
    readonly key: string;
    readonly environmentId: EnvironmentId;
    readonly pool: ReturnType<typeof createAvalonNotificationPool>;
    readonly stop: () => void;
  } | null = null;

  const reset = () => {
    session?.stop();
    session = null;
  };
  const sync = () => {
    const host = appAtomRegistry.get(avalonHostAtom);
    if (
      host._tag !== "host" ||
      !host.connected ||
      host.probe._tag !== "ready" ||
      AppState.currentState !== "active"
    )
      return reset();
    const me = host.probe.orgs.me[0];
    if (!me) return reset();
    const { environmentId } = host;
    const { orgId, personId } = me;
    // A replacement transport can arrive without an observed disconnected state.
    const generation = environmentSessionGenerationAtom(connectionAtomRuntime, environmentId);
    const key = JSON.stringify([environmentId, orgId, personId, appAtomRegistry.get(generation)]);
    if (key === session?.key) return;
    reset();
    const pool = createAvalonNotificationPool({
      environmentId,
      orgId,
      list: Notifications.getPresentedNotificationsAsync,
      dismiss: Notifications.dismissNotificationAsync,
      ask: (input) => askHost(environmentId, input, TRAY_WAIT_MS),
      badges: avalonBadges,
    });
    const unsubscribeBell = appAtomRegistry.subscribe(
      avalonBell.shown({ environmentId, orgId }),
      ({ items, unread }) => {
        if (items !== null) pool.bellChanged(unread);
      },
      { immediate: true },
    );
    const unsubscribeInbox = appAtomRegistry.subscribe(
      avalonClient.inbox({ environmentId, input: {} }),
      (result) => {
        if (result._tag === "Success" && result.value.live) pool.inboxChanged(result.value.value);
      },
      { immediate: true },
    );
    const unsubscribeGeneration = appAtomRegistry.subscribe(generation, sync);
    session = {
      key,
      environmentId,
      pool,
      stop() {
        pool.stop();
        unsubscribeGeneration();
        unsubscribeInbox();
        unsubscribeBell();
      },
    };
    pool.connect();
  };
  const unsubscribeEnd = avalonSessionEnds.onEnd(({ orgId }) => {
    if (session?.environmentId === orgId) reset();
    else session?.pool.restoreBadge();
  });
  const unsubscribeHost = appAtomRegistry.subscribe(avalonHostAtom, sync, { immediate: true });
  const appState = AppState.addEventListener("change", sync);
  const arrived = Notifications.addNotificationReceivedListener((notification) => {
    if (session && avalonNotificationEnvironmentId(notification) === session.environmentId)
      session.pool.arrived(notification);
  });
  return () => {
    reset();
    unsubscribeEnd();
    unsubscribeHost();
    appState.remove();
    arrived.remove();
  };
}
