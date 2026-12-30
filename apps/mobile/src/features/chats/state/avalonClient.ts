import { makeAvalonBellClient } from "@t3tools/client-runtime/avalon/avalonBellClient";
import { makeAvalonClient } from "@t3tools/client-runtime/avalon/avalonClient";
import { makeAvalonScreenReads } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { createAvalonRpcCommand } from "@t3tools/client-runtime/avalon/avalonAccess";
import { watchAvalonChatForPush } from "@t3tools/client-runtime/avalon-push";
import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import { createEnvironmentSubscriptionAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgsListResult } from "@t3tools/contracts/avalonChat";
import { AVALON_PUSH_WS_METHODS, type AvalonPushWatchInput } from "@t3tools/contracts/avalonPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonOutboxIdentity } from "@t3tools/client-runtime/avalon/avalonOutbox";

import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";
import {
  AVALON_ORGS_CACHE_KEY,
  clearAvalonCache,
  syncAvalonCacheIdentity,
  withAvalonCache,
  withAvalonCacheStream,
} from "./avalonCache";
import { makeAvalonDockPrefs } from "./avalonDockPrefs";
import { syncAvalonOutboxIdentity } from "./avalonOutboxRemoval";

export type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";

// Saved with the chats it names, and cleared with them when the identity changes.
const orgsCache = persistQuery(AvalonOrgsListResult);

/** The directory from a host's last `avalon.orgs.list` answer, for reading its cache offline. */
export const avalonCachedOrgsAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const cached = yield* withAvalonCache(orgsCache.load(environmentId, AVALON_ORGS_CACHE_KEY));
        return Option.getOrNull(cached);
      }),
    )
    .pipe(Atom.withLabel(`avalon:orgs-cache:${environmentId}`)),
);

const DOCK_STORAGE_KEY = "kin.phoneDock";

/** Each person's own bar, out of the cache: neither eviction nor clearing the cache resets it. */
export const avalonDockPrefs = makeAvalonDockPrefs({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  storage: {
    read: MobileSecureStorage.MobileSecureStorage.pipe(
      Effect.flatMap((storage) => storage.getItem(DOCK_STORAGE_KEY)),
    ),
    write: (text) =>
      MobileSecureStorage.MobileSecureStorage.pipe(
        Effect.flatMap((storage) => storage.setItem(DOCK_STORAGE_KEY, text)),
      ),
  },
});

// One per environment: two companies dropped together each finish, neither interrupts the other.
const forgetAvalonCacheAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime.fn((_: void) =>
    clearAvalonCache(environmentId).pipe(
      Effect.andThen(avalonDockPrefs.forget(environmentId)),
      Effect.andThen(
        Effect.sync(() => appAtomRegistry.refresh(avalonCachedOrgsAtom(environmentId))),
      ),
    ),
  ),
);

/** A removed host's directory goes from memory too, so the next person never reads them. */
export const forgetAvalonCache = (environmentId: EnvironmentId): Promise<void> => {
  const forget = forgetAvalonCacheAtom(environmentId);
  // Mounted for the call: an unmounted family member would be dropped before its result came.
  const unmount = appAtomRegistry.mount(forget);
  appAtomRegistry.set(forget, undefined);
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, forget, { suspendOnWaiting: true }),
  ).then(
    () => unmount(),
    (cause: unknown) => {
      unmount();
      throw cause;
    },
  );
};

/** The shared Avalon client, with this phone's device cache for the directory, chat list and chats. */
const avalon = makeAvalonClient(connectionAtomRuntime, appAtomRegistry, {
  cacheStream: withAvalonCacheStream,
  onOrgs: Effect.fn("AvalonCache.saveDirectory")(function* (
    environmentId: EnvironmentId,
    result: AvalonOrgsListResult,
  ) {
    const identity = avalonOutboxIdentity(result) ?? null;
    yield* syncAvalonCacheIdentity(environmentId, identity, (changed) =>
      Effect.promise(() => syncAvalonOutboxIdentity(environmentId, identity, changed)),
    );
    yield* withAvalonCache(orgsCache.save(environmentId, AVALON_ORGS_CACHE_KEY, result));
    appAtomRegistry.refresh(avalonCachedOrgsAtom(environmentId));
  }),
  choicesFollowTasks: true,
});

export const markAvalonHostKnown = avalon.markAvalonHostKnown;
export const retryAvalonAccess = avalon.retryAccess;
export const refreshAvalonAccessMe = avalon.refreshAccessMe;
export const refreshAvalonAgents = avalon.refreshAvalonAgents;
export const refreshAvalonBriefs = avalon.refreshAvalonBriefs;
export const refreshAvalonHost = avalon.refreshAvalonHost;
export const refreshAvalonCacheDays = avalon.refreshAvalonCacheDays;

/** What Avalon Flow told this person, on this phone's connection. */
export const avalonBell = makeAvalonBellClient(connectionAtomRuntime);

/** Push uses the phone's runtime; the rest is the shared client. */
export const avalonClient = {
  ...avalon.avalonClient,
  registerPush: createAvalonRpcCommand(connectionAtomRuntime, {
    label: "avalon:register-push",
    tag: AVALON_PUSH_WS_METHODS.registerDevice,
  }),
  unregisterPush: createAvalonRpcCommand(connectionAtomRuntime, {
    label: "avalon:unregister-push",
    tag: AVALON_PUSH_WS_METHODS.unregisterDevice,
  }),
  /** Which of this host's delivered notifications are settled, and the badge. */
  reconcilePush: createAvalonRpcCommand(connectionAtomRuntime, {
    label: "avalon:reconcile-push",
    tag: AVALON_PUSH_WS_METHODS.reconcile,
  }),
  /** Mounted while a chat is on screen: the host skips this device's pushes for it. */
  pushWatch: createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "avalon:push-watch",
    subscribe: ({ chatId }: AvalonPushWatchInput) =>
      Stream.fromEffect(watchAvalonChatForPush(chatId)),
    idleTtlMs: 0,
  }),
};

/** Which atom each data hook reads, and what a change reads again. */
export const avalonReads = makeAvalonScreenReads(avalon.avalonClient);
