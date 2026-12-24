import {
  avalonBadgeCount,
  avalonChatSettled,
  avalonInboxSettledSince,
  type AvalonInboxState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_PUSH_TOPICS_MAX,
  type EnvironmentId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPushTopic,
} from "@t3tools/contracts";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";

import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonBell, avalonClient } from "../state/avalonClient";
import { avalonHostAtom } from "../state/useAvalonHost";
import { avalonCoalesced } from "./avalonCoalesced";
import {
  avalonDeliveredTopics,
  avalonIncomingSettled,
  avalonNotificationEnvironmentId,
  avalonReconcileRemovals,
  avalonSettledNotificationIds,
} from "./avalonPushPayload";

const warn = (what: string) => (cause: unknown) => console.warn(what, cause);

/** Removes this host's delivered notifications for the chats `settled` says are done. */
export async function dismissAvalonNotifications(
  environmentId: EnvironmentId,
  settled: (chatId: AvalonChatId) => boolean,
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
    resetBadge ? Notifications.setBadgeCountAsync(0) : undefined,
    Notifications.getPresentedNotificationsAsync().then((presented) =>
      Promise.all(
        presented
          .filter((one) => avalonNotificationEnvironmentId(one) === environmentId)
          .map((one) => Notifications.dismissNotificationAsync(one.request.identifier)),
      ),
    ),
  ]);
}

const ASK_WITHIN_MS = 1_500;

/** The host's reconcile answer, or null when it fails or takes longer than `ASK_WITHIN_MS`. */
async function askHost(
  environmentId: EnvironmentId,
  input: { readonly orgId: AvalonOrgId; readonly topics: ReadonlyArray<AvalonPushTopic> },
) {
  let cancelLate: (() => void) | undefined;
  const late = new Promise<null>((resolve) => {
    cancelLate = scheduleAvalonBounded({ delayMs: ASK_WITHIN_MS, maxRuns: 1 }, () => {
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
  const host = appAtomRegistry.get(avalonHostAtom);
  if (host._tag !== "host") return false;
  const { sessionId } = avalonSessionEnds.namespaceOf(host.environmentId);
  const settled = await avalonIncomingSettled(notification, host.environmentId, (input) =>
    askHost(host.environmentId, input),
  ).catch(() => false);
  return (
    settled ||
    (avalonSessionEnds.namespaceOf(host.environmentId).sessionId !== sessionId &&
      avalonNotificationEnvironmentId(notification) === host.environmentId)
  );
}

/**
 * Asks the host which of its delivered notifications are settled and removes those, healing
 * a withdrawal the OS never woke the app for. `incoming` are pushes that just arrived, which the
 * tray may not list yet. Nothing delivered from it, nothing to ask.
 */
async function reconcileWithHost(
  environmentId: EnvironmentId,
  incoming: ReadonlyArray<unknown>,
  current: () => boolean,
): Promise<number | undefined> {
  let badge: number | undefined;
  const listed = await Notifications.getPresentedNotificationsAsync();
  const byOrg = new Map<AvalonOrgId, Set<AvalonPushTopic>>();
  for (const { orgId, topic } of avalonDeliveredTopics([...listed, ...incoming], environmentId))
    byOrg.set(orgId, (byOrg.get(orgId) ?? new Set()).add(topic));
  for (const [orgId, group] of byOrg) {
    const topics = [...group];
    for (let offset = 0; offset < topics.length; offset += AVALON_PUSH_TOPICS_MAX) {
      if (!current()) return;
      const result = await runAtomCommand(
        appAtomRegistry,
        avalonClient.reconcilePush,
        {
          environmentId,
          input: { orgId, topics: topics.slice(offset, offset + AVALON_PUSH_TOPICS_MAX) },
        },
        { reportFailure: false },
      );
      if (result._tag !== "Success" || !current()) continue;
      // A newer delivery can replace the same native identifier while the host answers.
      const presented = await Notifications.getPresentedNotificationsAsync();
      if (!current()) return;
      await Promise.all(
        avalonReconcileRemovals(presented, { environmentId, orgId }, result.value, Date.now()).map(
          (identifier) => Notifications.dismissNotificationAsync(identifier),
        ),
      );
      badge = result.value.badge;
    }
  }
  return badge;
}

/**
 * While the app is in front, the live inbox is the truth: the icon shows its count and the
 * notification pane drops chats with nothing left to read. Pushes keep the icon right otherwise.
 */
export function installAvalonNotificationSync(): () => void {
  let environmentId: EnvironmentId | null = null;
  let unsubscribeInbox: (() => void) | null = null;
  let unsubscribeBell: (() => void) | null = null;
  let bell = 0;
  let inbox: AvalonInboxState | null = null;
  let badge: number | null = null;
  // Once per coming to the front, when the host first answers; again whenever a push arrives,
  // with that push in the ask, or the inbox settles something. Calls during a check make one more.
  let reconciled = false;
  let generation = 0;
  const arrivals: Array<unknown> = [];
  const reconcileOnce = avalonCoalesced(async () => {
    const incoming = arrivals.splice(0);
    if (environmentId === null) return;
    const started = generation;
    const before = inbox;
    const count = await reconcileWithHost(
      environmentId,
      incoming,
      () => generation === started,
    ).catch(warn("Reconciling Avalon notifications failed"));
    if (typeof count === "number" && generation === started && before === inbox)
      updateBadge(count, true);
  });

  const updateBadge = (count: number, force = false) => {
    if (Platform.OS === "ios" && (force || count !== badge)) {
      badge = count;
      void Notifications.setBadgeCountAsync(count).catch(warn("Setting the Avalon badge failed"));
    }
  };

  const reconcile = () => {
    if (environmentId === null || inbox === null) return;
    const live = inbox;
    updateBadge(avalonBadgeCount(live) + bell);
    void dismissAvalonNotifications(environmentId, (chatId) =>
      avalonChatSettled(live, chatId),
    ).catch(warn("Clearing read Avalon notifications failed"));
  };

  const reset = () => {
    generation++;
    unsubscribeInbox?.();
    unsubscribeInbox = null;
    unsubscribeBell?.();
    unsubscribeBell = null;
    bell = 0;
    environmentId = null;
    arrivals.length = 0;
    inbox = null;
    reconciled = false;
    // Coming back, the phone may have changed the badge itself (a push), so set it again.
    badge = null;
  };

  // The host names the company after it connects, so this is asked again until it has.
  const watchBell = (host: AvalonHost) => {
    if (unsubscribeBell !== null || host._tag !== "host" || host.probe._tag !== "ready") return;
    const orgId = host.probe.orgs.me[0]?.orgId;
    if (orgId === undefined) return;
    unsubscribeBell = appAtomRegistry.subscribe(
      avalonBell.shown({ environmentId: host.environmentId, orgId }),
      ({ unread }) => {
        bell = unread;
        reconcile();
      },
      { immediate: true },
    );
  };

  const sync = () => {
    const host = appAtomRegistry.get(avalonHostAtom);
    const next =
      host._tag === "host" && AppState.currentState === "active" ? host.environmentId : null;
    if (next === environmentId) {
      watchBell(host);
      return reconcile();
    }
    reset();
    environmentId = next;
    if (next === null) return;
    watchBell(host);
    unsubscribeInbox = appAtomRegistry.subscribe(
      avalonClient.inbox({ environmentId: next, input: {} }),
      (result) => {
        // Only a live inbox: a saved one would put an old count back on the icon.
        if (result._tag !== "Success" || !result.value.live) return;
        const before = inbox;
        inbox = result.value.value;
        reconcile();
        if (!reconciled || (before !== null && avalonInboxSettledSince(before, inbox))) {
          reconciled = true;
          reconcileOnce();
        }
      },
      { immediate: true },
    );
  };

  const unsubscribeEnd = avalonSessionEnds.onEnd(({ orgId }) => {
    if (environmentId === orgId) reset();
    else if (inbox !== null) updateBadge(avalonBadgeCount(inbox) + bell, true);
  });
  const unsubscribeHost = appAtomRegistry.subscribe(avalonHostAtom, sync, { immediate: true });
  const appState = AppState.addEventListener("change", sync);
  const arrived = Notifications.addNotificationReceivedListener((notification) => {
    arrivals.push(notification);
    reconcileOnce();
  });
  return () => {
    reset();
    unsubscribeEnd();
    unsubscribeHost();
    appState.remove();
    arrived.remove();
  };
}
