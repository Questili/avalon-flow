import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import {
  environmentSessionGenerationAtom,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentAuthorizationError,
  AvalonChatError,
  type EnvironmentId,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";
import { Linking, Platform } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { requestAgentNotificationPermission } from "../../agent-awareness/notificationPermissions";
import { resolveApsEnvironment } from "../../agent-awareness/registrationPayload";
import { avalonCachedOrgsAtom, avalonClient } from "../state/avalonClient";
import { avalonHostAtom } from "../state/useAvalonHost";
import { AVALON_ANDROID_CHANNELS, AVALON_NOTIFICATION_CATEGORIES } from "./avalonCategories";
import {
  avalonActionDelivery,
  avalonNotificationRoute,
  avalonRefusedActionAlert,
} from "./avalonPushPayload";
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

// A refusal is final for this response; anything else (a dropped socket) waits for a connect.
const isFinalRefusal = Schema.is(Schema.Union([AvalonChatError, EnvironmentAuthorizationError]));

// Android shows a push only in a channel the app made; the server names one per kind.
async function createChannels(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const channels = await Promise.all(
    Object.entries(AVALON_ANDROID_CHANNELS).map(
      async ([identifier, { name, description, ...channel }]) => {
        const quiet = "quiet" in channel;
        try {
          const created = await Notifications.setNotificationChannelAsync(identifier, {
            name,
            description,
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

function registerCategories(): void {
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
      actions.map((action) => ({ ...action, options: { ...action.options } })),
    ).catch((cause: unknown) => console.warn(`Registering ${identifier} failed`, cause));
  }
}

// The usual host while another stands in, so a tap on its push waits for it instead of dropping.
const avalonHostEnvironment = () => {
  const host = appAtomRegistry.get(avalonHostAtom);
  return host._tag === "host" ? (host.standInFor ?? host.environmentId) : null;
};

const isConnected = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.connection
    .phase === "connected";

/** Button taps post once the host is connected, which on a cold start is after launch. */
function createActionDelivery() {
  const pending = new Map<string, { environmentId: EnvironmentId; input: AvalonWidgetsActInput }>();
  const inFlight = new Set<string>();
  const unsubscribeEnd = avalonSessionEnds.onEnd(({ orgId }) => {
    for (const [key, target] of pending) {
      if (target.environmentId !== orgId) continue;
      pending.delete(key);
      inFlight.delete(key);
    }
  });
  const flush = () => {
    for (const [key, target] of pending) {
      const delivery = avalonActionDelivery({
        hostEnvironmentId: avalonHostEnvironment(),
        targetEnvironmentId: target.environmentId,
        // A connected socket alone doesn't tell us who rejoined. The live directory does,
        // after the identity sweep has discarded the former person's pending responses.
        connected:
          avalonPushHost(appAtomRegistry.get(avalonHostAtom))?.environmentId ===
            target.environmentId && isConnected(target.environmentId),
        inFlight: inFlight.has(key),
      });
      if (delivery === "drop") {
        pending.delete(key);
        inFlight.delete(key);
        console.warn("Dropped an Avalon notification action for another host");
      }
      if (delivery !== "post") continue;
      inFlight.add(key);
      void runAtomCommand(appAtomRegistry, avalonClient.widgetAction, target, {
        reportFailure: false,
      }).then((result) => {
        if (pending.get(key) !== target) return;
        inFlight.delete(key);
        if (result._tag === "Success") {
          pending.delete(key);
          return;
        }
        const failure = squashAtomCommandFailure(result);
        if (isFinalRefusal(failure)) {
          // The chat is open by now, and its card shows the current state.
          pending.delete(key);
          console.warn("An Avalon notification action was refused", failure.message);
          const alert = avalonRefusedActionAlert(target.input.actionId, failure);
          Dialog.alert(alert.title, alert.message);
        }
      });
    }
  };
  const unsubscribePresentations = appAtomRegistry.subscribe(
    environmentPresentations.presentationsAtom,
    flush,
  );
  const unsubscribeHost = appAtomRegistry.subscribe(avalonHostAtom, flush);
  return {
    post: (environmentId: EnvironmentId, input: AvalonWidgetsActInput) => {
      pending.set(input.clientActionId, { environmentId, input });
      flush();
    },
    dispose: () => {
      unsubscribeEnd();
      unsubscribePresentations();
      unsubscribeHost();
      pending.clear();
    },
  };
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
      Dialog.alert(
        `${team ?? "This team"} may still notify this phone`,
        "Avalon Flow couldn't confirm with that computer. To stop them, remove this phone under Your devices from another device.",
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
  const channels = createChannels();
  registerCategories();
  const delivery = createActionDelivery();
  const handled = new Set<string>();
  const handleResponse = (response: Notifications.NotificationResponse) => {
    const route = avalonNotificationRoute(response);
    if (route === null || handled.has(route.responseKey)) return;
    handled.add(route.responseKey);
    const { sessionId } = avalonSessionEnds.namespaceOf(route.environmentId);
    whenRootNavigationReady(() => {
      if (avalonSessionEnds.namespaceOf(route.environmentId).sessionId === sessionId)
        navigate(route.paths);
    });
    if (route.act !== null) delivery.post(route.environmentId, route.act);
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
    subscription.remove();
    delivery.dispose();
    disposeRegistration();
  };
}
