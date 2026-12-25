import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import {
  environmentSessionGenerationAtom,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { getMessages, msg, onLocaleChange, type M } from "gt-react-native";
import { Linking, Platform } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { requestAgentNotificationPermission } from "../../agent-awareness/notificationPermissions";
import { resolveApsEnvironment } from "../../agent-awareness/registrationPayload";
import { avalonCachedOrgsAtom, avalonClient } from "../state/avalonClient";
import { avalonHostAtom } from "../state/useAvalonHost";
import { followAvalonAnswers, isConnected, avalonAnswers } from "./avalonAnswers";
import { AVALON_ANDROID_CHANNELS, AVALON_NOTIFICATION_CATEGORIES } from "./avalonCategories";
import { avalonTopicSettledNow } from "./avalonNotificationSync";
import { avalonNotificationRoute } from "./avalonPushPayload";
import { whenRootNavigationReady } from "../../../lib/rootNavigation";
import {
  createAvalonPushFence,
  createAvalonPushRefusals,
  avalonPushHost,
  avalonPushLeaveOrgs,
  avalonPushLeaveOutcome,
  avalonPushOs,
  avalonPushPermissionStep,
  avalonPushRegisterInput,
  avalonPushToken,
  type AvalonPushLeave,
} from "./avalonPushRegistration";

// Android shows a push only in a channel the app made; the server names one per kind.
async function createChannels(m: M): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const channels = await Promise.all(
    Object.entries(AVALON_ANDROID_CHANNELS).map(
      async ([identifier, { name, description, ...channel }]) => {
        const quiet = "quiet" in channel;
        try {
          const created = await Notifications.setNotificationChannelAsync(identifier, {
            name: m(name),
            description: m(description),
            importance: quiet
              ? Notifications.AndroidImportance.LOW
              : Notifications.AndroidImportance.HIGH,
          });
          return (
            quiet &&
            created?.id === identifier &&
            created.importance <= Notifications.AndroidImportance.LOW
          );
        } catch (cause) {
          console.warn(`Creating ${identifier} failed`, cause);
          return false;
        }
      },
    ),
  );
  return channels.some(Boolean);
}

function registerCategories(m: M): void {
  for (const [identifier, actions] of Object.entries(AVALON_NOTIFICATION_CATEGORIES)) {
    // An older build may have registered buttons here; the OS keeps them until removed.
    if (actions.length === 0) {
      void Notifications.deleteNotificationCategoryAsync(identifier).catch((cause: unknown) =>
        console.warn(`Removing ${identifier} failed`, cause),
      );
      continue;
    }
    void Notifications.setNotificationCategoryAsync(
      identifier,
      actions.map((action) => ({
        ...action,
        buttonTitle: m(action.buttonTitle),
        options: { ...action.options },
      })),
    ).catch((cause: unknown) => console.warn(`Registering ${identifier} failed`, cause));
  }
}

// A connect only registers a phone that already allows notifications; asking is `ask: true`.
let syncRegistration: ((ask: boolean) => void) | null = null;

const askPermission = () =>
  Effect.runPromise(
    requestAgentNotificationPermission.pipe(
      Effect.orElseSucceed(() => ({ type: "unsupported" }) as const),
    ),
  );

/**
 * An Avalon chat is on screen with its host connected: the moment to ask for Avalon's notifications, if
 * the phone hasn't said. Nothing is remembered, so an ask that can't run now never fires later.
 */
export function askForAvalonNotifications(): void {
  syncRegistration?.(true);
}

/** The Avalon notifications row: asks when the phone hasn't decided, otherwise opens the OS settings. */
export async function openAvalonNotificationSettings(): Promise<void> {
  const existing = await Notifications.getPermissionsAsync().catch(() => null);
  if (existing !== null && !existing.granted && existing.canAskAgain) {
    await askPermission();
    syncRegistration?.(false);
    return;
  }
  await Linking.openSettings();
}

// Leaving never waits longer than this on a host that is slow to answer.
const UNREGISTER_WAIT_MS = 4_000;
const pushFence = createAvalonPushFence();
// The token this run last registered; the OS's own after a restart.
let registeredToken: string | null = null;

const os = avalonPushOs(Platform.OS);

const deviceToken = async () =>
  registeredToken ??
  (os === null
    ? null
    : await Notifications.getDevicePushTokenAsync().then((device) =>
        avalonPushToken(os, device.data),
      ));

/** Takes this phone's token back from each org the host names, whatever the OS permission is now. */
async function takeBackPush(environmentId: EnvironmentId) {
  const fenced = pushFence.fence(environmentId);
  const cached = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, avalonCachedOrgsAtom(environmentId), {
      suspendOnWaiting: true,
    }).pipe(Effect.orElseSucceed(() => null)),
  );
  const host = appAtomRegistry.get(avalonHostAtom);
  const orgIds = avalonPushLeaveOrgs(host, environmentId, cached);
  const live =
    host._tag === "host" && host.environmentId === environmentId && host.probe._tag === "ready"
      ? host.probe.orgs
      : null;
  const team = (live ?? cached)?.orgs.find((org) => orgIds.includes(org.orgId))?.name ?? null;
  const answer = async () => {
    if (orgIds.length === 0) return null;
    // A phone that can't read its token (no Google Play services) is taken back by its session.
    const token = await deviceToken().catch(() => undefined);
    // Only an unsupported platform has no token.
    if (token === null) return "no token" as const;
    if (!isConnected(environmentId)) return null;
    await fenced;
    return Promise.all(
      orgIds.map(async (orgId) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          avalonClient.unregisterPush,
          { environmentId, input: token === undefined ? { orgId } : { orgId, token } },
          { reportFailure: false },
        );
        return result._tag === "Success";
      }),
    );
  };
  let cancelWait: (() => void) | undefined;
  const answers = await Promise.race([
    answer().catch((cause: unknown) => {
      console.warn("Avalon push unregister failed", cause);
      return null;
    }),
    new Promise<null>((resolve) => {
      cancelWait = scheduleAvalonBounded({ delayMs: UNREGISTER_WAIT_MS, maxRuns: 1 }, () => {
        resolve(null);
      });
    }),
  ]);
  cancelWait?.();
  return { outcome: avalonPushLeaveOutcome({ orgs: orgIds.length, answers }), team };
}

/** `forgetAvalonHost`'s optional arguments, for the connection controller to pass through. */
export type AvalonForgetHostExtras = [
  tell?: (outcome: AvalonPushLeave) => void,
  beforeRemove?: () => Promise<void>,
];

/**
 * Forgets a host after taking this phone's Avalon alerts back from it. Leaving always completes;
 * when the host didn't confirm, the person is told the alerts may continue, or `tell` is given
 * the outcome to tell it with others. `beforeRemove` runs between the two, such as a sign-out's
 * session end, which must finish before the removal's own clean-up starts.
 */
export async function forgetAvalonHost<A>(
  environmentId: EnvironmentId,
  remove: () => Promise<A>,
  tell?: (outcome: AvalonPushLeave) => void,
  beforeRemove?: () => Promise<void>,
): Promise<A> {
  if (os === null) {
    await beforeRemove?.();
    return remove();
  }
  // The alerts go back first: which teams to ask comes from the cache `beforeRemove` may clear.
  const { outcome, team } = await takeBackPush(environmentId);
  try {
    await beforeRemove?.();
    return await remove();
  } finally {
    pushFence.release(environmentId);
    if (tell !== undefined) tell(outcome);
    else if (outcome === "unconfirmed")
      void getMessages().then((m) =>
        Dialog.alert(
          team === null
            ? m(msg("This team may still notify this phone"))
            : m(msg`${{ team }} may still notify this phone`),
          m(
            msg(
              "Avalon Flow couldn't confirm with that computer. To stop them, remove this phone under Your devices from another device.",
            ),
          ),
        ),
      );
  }
}

/** Registers the APNs or FCM token with the Avalon host on every connect, for each org the viewer is in. */
function createTokenRegistration(channels: Promise<boolean>) {
  if (os === null) return () => {};
  const phone = os;
  let registered: string | null = null;
  let token: string | null = null;
  let permissionAsked = false;
  const refusals = createAvalonPushRefusals();
  const sandbox = resolveApsEnvironment(Constants.expoConfig?.extra?.appVariant) === "sandbox";

  const sync = async (ask: boolean) => {
    const host = avalonPushHost(appAtomRegistry.get(avalonHostAtom));
    if (host === null) return;
    const { environmentId } = host;
    const quietChannel = await channels;
    if (token === null) {
      const existing = await Notifications.getPermissionsAsync();
      const step = avalonPushPermissionStep(existing, {
        wanted: ask,
        asked: permissionAsked,
      });
      if (step === "wait") return;
      if (step === "ask") {
        permissionAsked = true;
        // The shared prompt: the OS shows it at most once, and a refusal stays a refusal.
        if ((await askPermission()).type !== "granted") return;
      }
      const device = await Notifications.getDevicePushTokenAsync();
      token ??= avalonPushToken(phone, device.data);
    }
    // Permissions and token lookup can outlive the person or team that requested them.
    const live = avalonPushHost(appAtomRegistry.get(avalonHostAtom));
    if (live?.environmentId !== environmentId || live.orgs !== host.orgs) return;
    const generation = appAtomRegistry.get(
      environmentSessionGenerationAtom(connectionAtomRuntime, environmentId),
    );
    const key = JSON.stringify([environmentId, generation, token, host.orgs.me]);
    if (registered === key) return;
    registered = key;
    const current = token;
    const orgs = host.orgs.me
      .map(({ orgId, personId }) => ({ environmentId, orgId, personId, token: current }))
      .filter((target) => !refusals.isRefused(target));
    const results = await Promise.all(
      orgs.map(async (target) => {
        // A host being forgotten gets no new registration; one already sent lands first.
        if (!pushFence.allows(environmentId)) return false;
        const sent = runAtomCommand(appAtomRegistry, avalonClient.registerPush, {
          environmentId,
          input: avalonPushRegisterInput({
            os: phone,
            orgId: target.orgId,
            token: current,
            sandbox,
            quietChannel,
          }),
        });
        pushFence.track(environmentId, sent);
        const result = await sent;
        if (result._tag === "Success") {
          registeredToken = current;
          return true;
        }
        const failure = squashAtomCommandFailure(result);
        if (refusals.note(target, failure)) {
          console.warn("Avalon push: this device is registered to someone else", target.orgId);
        }
        return refusals.isRefused(target);
      }),
    );
    // A failed org retries on the next host change instead of waiting for a new session.
    if (results.includes(false) && registered === key) {
      registered = null;
    }
  };
  const run = (ask = false) => {
    void sync(ask).catch((cause: unknown) =>
      console.warn("Avalon push registration failed", cause),
    );
  };

  syncRegistration = run;
  const unsubscribeHost = appAtomRegistry.subscribe(avalonHostAtom, () => run(), {
    immediate: true,
  });
  const tokenSubscription = Notifications.addPushTokenListener((next) => {
    if (typeof next.data !== "string") return;
    token = avalonPushToken(phone, next.data);
    run();
  });
  return () => {
    syncRegistration = null;
    unsubscribeHost();
    tokenSubscription.remove();
  };
}

/** Avalon's buttons, channels, taps and push token. Installed before the agent router, which clears the cold-start response. */
export function installAvalonNotifications(
  navigate: (paths: readonly string[]) => void,
): () => void {
  const refreshLabels = async () => {
    try {
      const m = await getMessages();
      registerCategories(m);
      return await createChannels(m);
    } catch (cause) {
      console.warn("Registering Avalon notification labels failed", cause);
      return false;
    }
  };
  const channels = refreshLabels();
  const unsubscribeLocale = onLocaleChange(() => void refreshLabels());
  const stopAnswers = followAvalonAnswers();
  const handled = new Set<string>();
  const pending = new Set<string>();
  let disposed = false;
  const handleResponse = (response: Notifications.NotificationResponse) => {
    const route = avalonNotificationRoute(response);
    if (route === null) return;
    const { sessionId } = avalonSessionEnds.namespaceOf(route.environmentId);
    const key = JSON.stringify([sessionId, route.responseKey]);
    if (handled.has(key) || pending.has(key)) return;
    pending.add(key);
    const open = async () => {
      if (disposed) return;
      const stale = await avalonTopicSettledNow(response.notification);
      if (disposed || avalonSessionEnds.namespaceOf(route.environmentId).sessionId !== sessionId)
        return;
      const destination = stale ? avalonNotificationRoute(response, true) : route;
      if (!destination) return;
      try {
        navigate(destination.paths);
      } catch (cause) {
        const fallback = avalonNotificationRoute(response, true);
        if (
          !fallback ||
          (destination.paths.length === 1 && destination.paths[0] === fallback.paths[0])
        )
          throw cause;
        navigate(fallback.paths);
      }
      handled.add(key);
      if (destination.act !== null)
        await avalonAnswers.post({
          environmentId: destination.environmentId,
          chatId: destination.chatId,
          input: destination.act,
        });
    };
    whenRootNavigationReady(() => {
      void open()
        .catch((cause: unknown) => console.warn("Opening an Avalon notification failed", cause))
        .finally(() => pending.delete(key));
    });
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  try {
    const coldStart = Notifications.getLastNotificationResponse();
    if (coldStart !== null) handleResponse(coldStart);
  } catch (cause) {
    // A build without the native module throws here; that must not stop the app's other services.
    console.warn("Reading the Avalon cold-start notification failed", cause);
  }
  const disposeRegistration = createTokenRegistration(channels);

  return () => {
    disposed = true;
    subscription.remove();
    unsubscribeLocale();
    stopAnswers();
    disposeRegistration();
  };
}
