import { makeAvalonClient } from "@t3tools/client-runtime/avalon/avalonClient";
import type { AvalonDestination } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { makeAvalonScreenReads } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { createAvalonRpcCommand } from "@t3tools/client-runtime/avalon/avalonAccess";
import { watchAvalonChatForPush } from "@t3tools/client-runtime/avalon-push";
import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import { createEnvironmentSubscriptionAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_PUSH_WS_METHODS,
  AvalonOrgsListResult,
  type EnvironmentId,
  type AvalonPushWatchInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Atom, AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonOutboxIdentity } from "@t3tools/client-runtime/avalon/avalonOutbox";

import {
  clearAvalonCache,
  syncAvalonCacheIdentity,
  withAvalonCache,
  withAvalonCacheStream,
} from "./avalonCache";
import { syncAvalonOutboxIdentity } from "./avalonOutboxRemoval";

export type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";

// Saved with the chats it names, and cleared with them when the identity changes.
const orgsCache = persistQuery(AvalonOrgsListResult);
const ORGS_CACHE_KEY = "orgs";

/** The directory from a host's last `avalon.orgs.list` answer, for reading its cache offline. */
export const avalonCachedOrgsAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const cached = yield* withAvalonCache(orgsCache.load(environmentId, ORGS_CACHE_KEY));
        return Option.getOrNull(cached);
      }),
    )
    .pipe(Atom.withLabel(`avalon:orgs-cache:${environmentId}`)),
);

// "docs" is the name a device saved before Files took Docs' place in the dock.
const dockCache = persistQuery(
  Schema.Array(Schema.Literals(["chats", "tasks", "money", "clients", "files", "docs"])),
);
const DOCK_CACHE_KEY = "dock";

/** The dock this device last drew from a live answer, for a cold start offline. */
export const avalonCachedDockAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const cached = yield* withAvalonCache(dockCache.load(environmentId, DOCK_CACHE_KEY));
        return Option.getOrNull(
          Option.map(cached, (tabs) =>
            tabs.map((tab): AvalonDestination => (tab === "docs" ? "files" : tab)),
          ),
        );
      }),
    )
    .pipe(Atom.withLabel(`avalon:dock-cache:${environmentId}`)),
);

export const saveAvalonDockAtom = connectionAtomRuntime.fn(
  (input: {
    readonly environmentId: EnvironmentId;
    readonly tabs: ReadonlyArray<AvalonDestination>;
  }) =>
    withAvalonCache(dockCache.save(input.environmentId, DOCK_CACHE_KEY, input.tabs)).pipe(
      Effect.andThen(
        Effect.sync(() => appAtomRegistry.refresh(avalonCachedDockAtom(input.environmentId))),
      ),
    ),
);

// One per environment: two companies dropped together each finish, neither interrupts the other.
const forgetAvalonCacheAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime.fn((_: void) =>
    clearAvalonCache(environmentId).pipe(
      Effect.andThen(
        Effect.sync(() => {
          appAtomRegistry.refresh(avalonCachedOrgsAtom(environmentId));
          appAtomRegistry.refresh(avalonCachedDockAtom(environmentId));
        }),
      ),
    ),
  ),
);

/** A removed host's directory and dock go from memory too, so the next person never reads them. */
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
    yield* withAvalonCache(orgsCache.save(environmentId, ORGS_CACHE_KEY, result));
    appAtomRegistry.refresh(avalonCachedOrgsAtom(environmentId));
  }),
  choicesFollowTasks: true,
});

export const markAvalonHostKnown = avalon.markAvalonHostKnown;
export const retryAvalonWorkLive = avalon.retryAvalonWorkLive;
export const retryAvalonAccess = avalon.retryAccess;
export const refreshAvalonAccessMe = avalon.refreshAccessMe;
export const refreshAvalonAgents = avalon.refreshAvalonAgents;
export const refreshAvalonBriefs = avalon.refreshAvalonBriefs;
export const refreshAvalonHost = avalon.refreshAvalonHost;
export const refreshAvalonCacheDays = avalon.refreshAvalonCacheDays;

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
export const avalonReads = makeAvalonScreenReads(avalon.avalonClient, appAtomRegistry);
