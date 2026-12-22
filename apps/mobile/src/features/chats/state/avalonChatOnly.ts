import { useAtomValue } from "@effect/atom-react";
import {
  avalonAccessAtom,
  avalonAccessMeAtom,
  avalonTeamAccessAtom,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonClientsStartFilter,
  avalonSeesClients,
  type AvalonClientsFilter,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonOwnerMayLink } from "@t3tools/client-runtime/avalon/avalonDevices";
import { avalonPlaceReach, type AvalonPlaceReach } from "@t3tools/client-runtime/avalon/avalonJoin";
import { makeAvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import {
  avalonViewerScope,
  type AvalonViewerScope,
} from "@t3tools/client-runtime/avalon/avalonViewerScope";
import {
  avalonAccessEnded,
  avalonAppShell,
  avalonChatOnlyEnvironments,
  avalonViewerOwnerLevel,
  type AvalonAppShell,
} from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  EnvironmentId,
  type AvalonOrgId,
  avalonOwnerLevel,
  type AvalonPersonAccess,
  type SessionGrantInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect } from "react";

import { environmentCatalog } from "../../../connection/catalog";
import { connectionAtomRuntime } from "../../../connection/runtime";
import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../../../state/atom-registry";
import { serverEnvironment } from "../../../state/server";
import { environmentSession } from "../../../state/session";
import { avalonNewlyEnded } from "../avalonHomeTabs";
import { avalonClient, refreshAvalonAccessMe } from "./avalonClient";

const AVALON_CHAT_ONLY_STORAGE_KEY = "avalon.chatOnlyEnvironmentIds";
const RememberedIds = Schema.fromJsonString(Schema.Array(EnvironmentId));
const decodeRemembered = Schema.decodeUnknownOption(RememberedIds);
const encodeRemembered = Schema.encodeSync(RememberedIds);

const rememberedAtom = connectionAtomRuntime.atom(
  MobileSecureStorage.MobileSecureStorage.pipe(
    Effect.flatMap((storage) => storage.getItem(AVALON_CHAT_ONLY_STORAGE_KEY)),
    Effect.map(
      (saved) => new Set(saved === null ? [] : Option.getOrElse(decodeRemembered(saved), () => [])),
    ),
    Effect.orElseSucceed(() => new Set<EnvironmentId>()),
  ),
);

const rememberAtom = connectionAtomRuntime.fn((ids: ReadonlyArray<EnvironmentId>, get) =>
  MobileSecureStorage.MobileSecureStorage.pipe(
    Effect.flatMap((storage) =>
      storage.setItem(AVALON_CHAT_ONLY_STORAGE_KEY, encodeRemembered(ids)),
    ),
    Effect.andThen(Effect.sync(() => get.refresh(rememberedAtom))),
    Effect.catch(() => Effect.logWarning("Saving the chat-only environments failed")),
  ),
);

interface ChatOnlyState {
  /** False until the saved environments and the remembered answers have loaded. */
  readonly ready: boolean;
  readonly saved: number;
  readonly chatOnly: ReadonlyArray<EnvironmentId>;
  readonly remembered: ReadonlySet<EnvironmentId> | null;
}

/** Which saved environments hold a teammate's session, from each session's own grants. */
const chatOnlyStateAtom = Atom.make((get): ChatOnlyState => {
  const rememberedResult = get(rememberedAtom);
  const remembered = AsyncResult.getOrElse(rememberedResult, () => null);
  const catalog = get(environmentCatalog.catalogValueAtom);
  const saved = [...catalog.entries.keys()];
  if (remembered === null) return { ready: false, saved: saved.length, chatOnly: [], remembered };
  const chatOnly = avalonChatOnlyEnvironments({
    saved,
    remembered,
    session: (environmentId) => {
      const session = get(environmentSession.sessionStateAtom(environmentId));
      return session._tag === "Success" ? session.value : null;
    },
  });
  // An owner's device remembers none and never waits on the catalog.
  return {
    ready: catalog.isReady || remembered.size === 0,
    saved: saved.length,
    chatOnly,
    remembered,
  };
}).pipe(Atom.withLabel("avalon:chat-only-environments"));

const sameIds = (left: ReadonlyArray<EnvironmentId>, right: ReadonlySet<EnvironmentId>) =>
  left.length === right.size && left.every((id) => right.has(id));

export const avalonAppShellAtom = Atom.make((get): AvalonAppShell => {
  const state = get(chatOnlyStateAtom);
  return avalonAppShell({
    ready: state.ready,
    saved: state.saved,
    chatOnly: state.chatOnly.length,
  });
});

const environmentChatOnlyAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(chatOnlyStateAtom).chatOnly.includes(environmentId)),
);

/** Whether the app is the coding app or, on a teammate's phone, only Avalon. */
export function useAvalonAppShell(): AvalonAppShell {
  return useAtomValue(avalonAppShellAtom);
}

/** The saved environments this device reaches as a teammate. */
export function useChatOnlyEnvironments(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(chatOnlyStateAtom, (state) => state.chatOnly);
}

export function readEnvironmentChatOnly(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(environmentChatOnlyAtom(environmentId));
}

const accessEndedAtom = Atom.make((get) =>
  get(chatOnlyStateAtom).chatOnly.filter((environmentId) =>
    avalonAccessEnded(
      AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null),
    ),
  ),
).pipe(Atom.withLabel("avalon:access-ended"));

/** The saved environments, a teammate's aside, whose host refused this phone's sign-in. */
const signedOutAtom = Atom.make((get) => {
  const { chatOnly } = get(chatOnlyStateAtom);
  return [...get(environmentCatalog.catalogValueAtom).entries.keys()].filter(
    (environmentId) =>
      !chatOnly.includes(environmentId) &&
      avalonAccessEnded(
        AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null),
      ),
  );
}).pipe(Atom.withLabel("avalon:signed-out"));

/**
 * Every saved environment whose host rejected this phone's session itself: a teammate's ended
 * access and an owner's signed-out phone alike. The one signal (`avalonAccessEnded`) is a blocked
 * connection whose failure says `sessionCredentialRejected`; a network loss, a host restart or a
 * token that refreshes never sets it.
 */
const revokedAtom = Atom.make((get) =>
  [...get(environmentCatalog.catalogValueAtom).entries.keys()].filter((environmentId) =>
    avalonAccessEnded(
      AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null),
    ),
  ),
).pipe(Atom.withLabel("avalon:revoked"));

/** The environments whose host ended this phone's session, teammate or owner. */
export function useAvalonRevoked(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(revokedAtom);
}

/** Each needs a new pairing link: retrying the ended sign-in can't bring it back. */
export function useAvalonSignedOut(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(signedOutAtom);
}

/** The teammate sessions the host has ended; each needs a new join link. */
export function useAvalonAccessEnded(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(accessEndedAtom);
}

/**
 * Runs `onEnded` with the sessions, teammate or owner, whose host just ended them, so no open
 * chat is left retrying and what the phone held of that company can be dropped.
 */
export function installAvalonAccessEnded(
  onEnded: (ended: ReadonlyArray<EnvironmentId>) => void,
): () => void {
  let last = appAtomRegistry.get(revokedAtom);
  return appAtomRegistry.subscribe(revokedAtom, (ended) => {
    const newly = avalonNewlyEnded(last, ended);
    last = ended;
    if (newly.length > 0) onEnded(newly);
  });
}

/** Resolves once this environment's own session says what it is, so a join lands on the right app. */
export function whenEnvironmentSessionKnown(environmentId: EnvironmentId): Promise<void> {
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    let done = false;
    const read = (session: AsyncResult.AsyncResult<unknown, unknown>) => {
      if (done || session._tag !== "Success") return;
      done = true;
      unsubscribe();
      resolve();
    };
    unsubscribe = appAtomRegistry.subscribe(
      environmentSession.sessionStateAtom(environmentId),
      read,
      { immediate: true },
    );
    if (done) unsubscribe();
  });
}

/** Keeps the device's memory of its teammate sessions current, for a cold start offline. */
export function installAvalonChatOnlyMemory(): () => void {
  return appAtomRegistry.subscribe(
    chatOnlyStateAtom,
    (state) => {
      if (!state.ready || state.remembered === null) return;
      if (!sameIds(state.chatOnly, state.remembered))
        appAtomRegistry.set(rememberAtom, state.chatOnly);
    },
    { immediate: true },
  );
}

const noAccessAtom = Atom.make<AvalonPersonAccess | null>(null);
const noMeAtom = Atom.make(null);

/** Whether the viewer is the owner or a co-owner on this host: their own kind, from the host. */
export function useAvalonOwnerLevel(
  environmentId: EnvironmentId | null,
  session: SessionGrantInput | null,
): boolean {
  const access = useAtomValue(
    environmentId === null ? noAccessAtom : avalonAccessAtom(connectionAtomRuntime, environmentId),
  );
  return avalonViewerOwnerLevel(access, session);
}

/** Whether this session is the owner or a co-owner here, from what the phone already holds. */
export const avalonOwnerLevelAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    avalonViewerOwnerLevel(
      get(avalonAccessAtom(connectionAtomRuntime, environmentId)),
      get(environmentSession.sessionStateValueAtom(environmentId)),
    ),
  ),
);

/** The destinations this session has here: the dock's, with the owner level as `useAvalonOwnerLevel`. */
export const avalonPlacesAtom = makeAvalonPlaces({
  avalonClient,
  runtime: connectionAtomRuntime,
  ownerLevel: avalonOwnerLevelAtom,
});

/** The places a member reaches (switched on, or a project they lead); null until the host says. */
export function useAvalonPlaceReach(environmentId: EnvironmentId): AvalonPlaceReach | null {
  return avalonPlaceReach(useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId)));
}

/** What part of the company the viewer sees, for words that must not overclaim. */
export function useAvalonViewerScope(environmentId: EnvironmentId): AvalonViewerScope {
  return avalonViewerScope(useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId)));
}

/** Whether a client's name opens its page for this viewer: owner level, Clients on, or a lead. */
export function useAvalonOpensClients(environmentId: EnvironmentId): boolean {
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  return avalonOwnerLevel(me?.access) || avalonPlaceReach(me)?.clients === true;
}

/** Whether the host says the viewer is the owner or a co-owner here; false until it has. */
export function useAvalonIsOwnerLevel(environmentId: EnvironmentId): boolean {
  return avalonOwnerLevel(
    useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId))?.access,
  );
}

/**
 * Whether the viewer sees every client and may add a prospect: owner level, or Clients on. Null
 * until the host says who they are.
 */
export function useAvalonSeesClients(environmentId: EnvironmentId | null): boolean | null {
  const me = useAtomValue(
    environmentId === null ? noMeAtom : avalonAccessMeAtom(connectionAtomRuntime, environmentId),
  );
  return me == null ? null : avalonSeesClients(me);
}

/** Where the clients list starts: a teammate with Clients on, on their own. */
export function useAvalonClientsStart(environmentId: EnvironmentId): AvalonClientsFilter {
  return avalonClientsStartFilter(
    useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId)),
  );
}

/**
 * The host's public address, for a link shown to another device; undefined when it has none or
 * is older. Read again as the link shows: the address follows the host's tunnel.
 */
export function useAvalonPublicUrl(environmentId: EnvironmentId): string | undefined {
  const publicUrl = useAtomValue(
    avalonAccessMeAtom(connectionAtomRuntime, environmentId),
  )?.publicUrl;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- nothing announces a tunnel coming up or going down, so a shown link reads the host again.
  useEffect(() => refreshAvalonAccessMe(environmentId), [environmentId]);
  return publicUrl;
}

/** A pushed record can belong to a different team than the host's first one. */
export function useAvalonListViewer(environmentId: EnvironmentId, orgId: AvalonOrgId) {
  const result = useAtomValue(avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId));
  return result._tag === "Success" ? result.value : null;
}

const noOwnerLinkAtom = Atom.make(null);

/**
 * Whether this phone may make the owner's link for a new device, as Sharing & access's Create
 * link may: every scope the link hands out, and managed policy allowing remote clients.
 */
export function useAvalonOwnerMayLink(environmentId: EnvironmentId | null): boolean {
  const session = useAtomValue(
    environmentId === null
      ? noOwnerLinkAtom
      : environmentSession.sessionStateValueAtom(environmentId),
  );
  const config = useAtomValue(
    environmentId === null ? noOwnerLinkAtom : serverEnvironment.configValueAtom(environmentId),
  );
  return avalonOwnerMayLink(session, config?.managedPolicy);
}
