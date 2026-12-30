import { useAtomValue } from "@effect/atom-react";
import {
  avalonGate,
  type AvalonGate,
  type AvalonPermission,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonHostLink,
  avalonHostIdToSave,
  avalonHostOnPage,
  makeAvalonHostAtoms,
  type AvalonHost,
  type AvalonPageHost,
  type AvalonRouteHost,
} from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonInboxState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonInboxScreenState,
  type AvalonInboxScreenState,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";
import { avalonWorkingAgents } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type {
  AvalonAgentId,
  AvalonOrgId,
  AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { avalonClient, markAvalonHostKnown } from "./avalonClient";

const AVALON_HOST_STORAGE_KEY = "t3code:avalon:host";

// The host that last answered with an identity, so a reload picks the same one first.
function readSavedHost(): EnvironmentId | null {
  try {
    const id = window.localStorage.getItem(AVALON_HOST_STORAGE_KEY);
    return id === null ? null : EnvironmentId.make(id);
  } catch {
    return null;
  }
}
const savedHost = { id: typeof window === "undefined" ? null : readSavedHost() };

/** This browser has reached an Avalon host before. */
export function hasSavedAvalonHost(): boolean {
  return savedHost.id !== null;
}

// Each host's last directory, so an offline chat still names its lead and knows the viewer.
const lastOrgs = new Map<EnvironmentId, AvalonOrgsListResult>();

const cachedOrgs = (environmentId: EnvironmentId) => lastOrgs.get(environmentId) ?? null;

const avalonHostAtoms = makeAvalonHostAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationsAtom: environmentPresentations.presentationsAtom,
  orgs: avalonClient.orgs,
  rememberOrgs: (environmentId, orgs) => lastOrgs.set(environmentId, orgs),
  cachedOrgs: () => cachedOrgs,
  savedHostId: () => savedHost.id,
  markKnown: markAvalonHostKnown,
});
const avalonHostAtAtom = avalonHostAtoms.hostAtAtom;
/** A named environment as an Avalon host, for screens that let the person pick among several. */
export const avalonRouteHostAtom = avalonHostAtAtom;

const avalonUsualHostAtom: Atom.Atom<AvalonHost> = Atom.make((get): AvalonHost => {
  const host = get(avalonHostAtoms.hostAtom);
  const toSave = avalonHostIdToSave(host);
  if (toSave !== null && toSave !== savedHost.id) {
    savedHost.id = toSave;
    try {
      window.localStorage.setItem(AVALON_HOST_STORAGE_KEY, toSave);
    } catch {
      // Storage can be full or blocked; the next load just searches again.
    }
  }
  return host;
}).pipe(Atom.withLabel("avalon:host:saved"));

/** What the Avalon page last open says of its host; it holds behind the app's own Settings. */
export const avalonPageHostAtom = Atom.make<AvalonPageHost>({ named: null, covered: false }).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:host:page"),
);

export function avalonPageHostIn(pathname: string, searchStr: string): AvalonPageHost {
  const id = /^\/avalon\/([^/]+)\/[^/]+\/[^/]/.exec(pathname)?.[1];
  const search = new URLSearchParams(searchStr);
  return {
    named: id === undefined ? null : EnvironmentId.make(decodeURIComponent(id)),
    covered: search.has("settings") || search.has("agent"),
  };
}

/** The host the whole screen belongs to (`avalonHostOnPage`); being on a page never saves it. */
export const avalonHostAtom: Atom.Atom<AvalonHost> = Atom.make((get): AvalonHost => {
  const usual = get(avalonUsualHostAtom);
  return avalonHostOnPage({
    usual,
    page: get(avalonPageHostAtom),
    at: (environmentId) => get(avalonHostAtAtom(environmentId)),
    ...Option.match(get.self<AvalonHost>(), {
      onNone: () => ({}),
      onSome: (previous) => ({ previous }),
    }),
  });
}).pipe(Atom.withLabel("avalon:host:on-page"));

/** Whether the host a route names is reachable right now, asked at the moment of a change. */
export function avalonHostConnected(environmentId: EnvironmentId): boolean {
  const host = appAtomRegistry.get(avalonHostAtAtom(environmentId));
  return host._tag === "host" && host.connected;
}

/** The directory a host last answered with, while this page has seen one. */
export const avalonCachedOrgs = cachedOrgs;

/** Makes `environmentId` the usual host, so Avalon opens there first and stops standing in. */
export function chooseAvalonHost(environmentId: EnvironmentId) {
  savedHost.id = environmentId;
  try {
    window.localStorage.setItem(AVALON_HOST_STORAGE_KEY, environmentId);
  } catch {
    // Storage can be full or blocked; this page still uses it until reload.
  }
  appAtomRegistry.refresh(avalonHostAtoms.hostAtom);
}

/** The company this browser's Avalon host names first; null until a connected host has answered. */
export function avalonHostTarget(host: AvalonHost) {
  return host._tag === "host" && host.connected ? avalonHostKeptTarget(host) : null;
}

/** The same company while its host is offline too, from its last answer: for finding your way. */
export function avalonHostKeptTarget(host: AvalonHost) {
  if (host._tag !== "host" || host.probe._tag !== "ready") return null;
  const me = host.probe.orgs.me[0];
  return me === undefined ? null : { environmentId: host.environmentId, orgId: me.orgId };
}

/** The host of the company on screen. `none` on plain T3 servers and with Avalon off. */
export function useAvalonHost(): AvalonHost {
  return useAtomValue(avalonHostAtom);
}

/** What a page gated on one permission shows before its reads; null once it may read. */
export function useAvalonGate(
  permission: Atom.Atom<AvalonPermission>,
  environmentId: EnvironmentId,
): AvalonGate {
  return avalonGate(useAtomValue(permission), avalonHostLink(useAvalonHostAt(environmentId)));
}

/** The Avalon host a route names; `unpaired` when it isn't in this browser's catalog. */
export function useAvalonHostAt(environmentId: EnvironmentId): AvalonRouteHost {
  return useAtomValue(avalonHostAtAtom(environmentId));
}

type InboxResult = AsyncResult.AsyncResult<AvalonSynced<AvalonInboxState>, unknown> | null;
const noInboxAtom: Atom.Atom<InboxResult> = Atom.make<InboxResult>(null);

/** The Avalon host's inbox as one screen state, plus a retry for whichever read failed. */
/** The agents on a live run, from the chat list's live rows (`avalonWorkingAgents`). */
export function useAvalonWorkingAgents(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
): ReadonlySet<AvalonAgentId> {
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  return avalonWorkingAgents(
    inbox._tag === "Success" ? inbox.value.value.chats : null,
    leads._tag === "Success" ? leads.value.leads : [],
  );
}

export function useAvalonInbox(): {
  readonly host: AvalonHost;
  readonly state: AvalonInboxScreenState;
  readonly retry: () => void;
  /** Reads the inbox again, for a row the host says has moved on. */
  readonly reread: () => void;
} {
  const host = useAvalonHost();
  const environmentId = host._tag === "host" ? host.environmentId : null;
  const inboxAtom: Atom.Atom<InboxResult> =
    environmentId === null ? noInboxAtom : avalonClient.inbox({ environmentId, input: {} });
  const state = avalonInboxScreenState(host, useAtomValue(inboxAtom));
  const retry = () => {
    if (environmentId === null || state._tag !== "error") return;
    if (state.retry === "orgs")
      appAtomRegistry.refresh(avalonClient.orgs({ environmentId, input: {} }));
    else appAtomRegistry.refresh(inboxAtom);
  };
  const reread = () => {
    if (environmentId !== null) appAtomRegistry.refresh(inboxAtom);
  };
  return { host, state, retry, reread };
}
