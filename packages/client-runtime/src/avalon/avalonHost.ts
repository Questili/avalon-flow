import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  AvalonChatError,
  type AvalonOrgsListInput,
  type AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentConnectionPresentation } from "../connection/presentation.ts";

/** What one connected environment's `avalon.orgs.list` says about Avalon there. */
export type AvalonProbe =
  | { readonly _tag: "pending" }
  | { readonly _tag: "ready"; readonly orgs: AvalonOrgsListResult }
  /** An Avalon host that maps this session to no person. */
  | { readonly _tag: "noIdentity"; readonly orgs: AvalonOrgsListResult }
  | { readonly _tag: "unauthorized"; readonly message: string }
  /** `transient` for transport failures and timeouts: the host may still be Avalon. */
  | { readonly _tag: "error"; readonly message: string; readonly transient: boolean }
  /** A plain T3 server, or Avalon turned off, misconfigured or failed at startup (`disabled`). */
  | { readonly _tag: "notAvalon" };

const isAvalonChatError = Schema.is(AvalonChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

const defectMessage = (defect: unknown) =>
  typeof defect === "string" ? defect : defect instanceof Error ? defect.message : "";

/** A server without the call answers `Exit.die("Unknown request tag: ...")`. */
export const avalonHostLacksCall = (cause: Cause.Cause<unknown>) =>
  cause.reasons
    .filter(Cause.isDieReason)
    .some((reason) => defectMessage(reason.defect).includes("Unknown request tag"));

export function classifyAvalonProbe(
  result: AsyncResult.AsyncResult<AvalonOrgsListResult, unknown>,
): AvalonProbe {
  if (result._tag === "Success") {
    return result.value.me.length === 0
      ? { _tag: "noIdentity", orgs: result.value }
      : { _tag: "ready", orgs: result.value };
  }
  if (result._tag === "Initial") return { _tag: "pending" };
  const failures = result.cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error);
  for (const error of failures) {
    if (isAuthorizationError(error)) return { _tag: "unauthorized", message: error.message };
    if (isAvalonChatError(error)) {
      if (error.reason === "disabled") return { _tag: "notAvalon" };
      // Known hosts retry `unavailable`; a host never seen as Avalon gets here with it.
      return { _tag: "error", message: error.message, transient: error.reason === "unavailable" };
    }
  }
  if (failures.length === 0 && Cause.hasDies(result.cause)) {
    if (avalonHostLacksCall(result.cause)) return { _tag: "notAvalon" };
    // Any other defect, such as a decode failure, is a broken Avalon host, not a missing one.
    return { _tag: "error", message: Cause.pretty(result.cause), transient: false };
  }
  if (Cause.hasInterruptsOnly(result.cause)) return { _tag: "pending" };
  // Transport loss, an unreachable environment, or a timeout says nothing about Avalon.
  return { _tag: "error", message: Cause.pretty(result.cause), transient: true };
}

export interface AvalonHostCandidate {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  /** Down for more than a blip: switched off, failing, or unsupported. See `avalonHostCandidate`. */
  readonly down?: boolean;
  /** Switched off on this device by the person, which is not the same as unreachable. */
  readonly off?: boolean;
}

/**
 * One environment as an Avalon host candidate. A first `connecting` or a `reconnecting` that hasn't
 * failed yet is a blip, so the saved host holds through it; `available` is a switched-off one.
 */
export function avalonHostCandidate(
  environmentId: EnvironmentId,
  connection: Pick<EnvironmentConnectionPresentation, "phase" | "error">,
): AvalonHostCandidate {
  const { phase } = connection;
  return {
    environmentId,
    connected: phase === "connected",
    off: phase === "available",
    down:
      phase === "available" ||
      phase === "offline" ||
      phase === "error" ||
      phase === "unsupported" ||
      (phase === "reconnecting" && connection.error !== null),
  };
}

export type AvalonHost =
  /** Still loading the saved host or waiting on a probe. */
  | { readonly _tag: "searching" }
  /**
   * No environment hosts Avalon; hide every Avalon entry point. `unreachable`: some saved here aren't
   * answering, so Avalon may be on one of them, rather than none running it.
   */
  | { readonly _tag: "none"; readonly unreachable?: true }
  | {
      readonly _tag: "host";
      readonly environmentId: EnvironmentId;
      /** False for a saved host that is offline: show its cache. */
      readonly connected: boolean;
      /** Not connected, and no attempt has failed yet: a first try or a blip, not known to be offline. */
      readonly connecting?: true;
      readonly probe: AvalonProbe;
      /**
       * The saved host this one stands in for while it is down; never saved, so Avalon goes back
       * when it returns.
       */
      readonly standInFor?: EnvironmentId;
      /** The saved host was switched off here, so standing in needs no warning. */
      readonly usualOff?: true;
    };

/** A route's host; `unpaired` when this device's catalog doesn't hold the route's environment. */
export type AvalonRouteHost = AvalonHost | { readonly _tag: "unpaired" };

const isTransient = (probe: AvalonProbe) => probe._tag === "error" && probe.transient;

/**
 * One host's probe, connected or not. A dropped or restarting host is asked again; until it answers,
 * who is who stays as it last said, so an open page isn't thrown away, and the viewer's own messages
 * and a chat's name don't fall back to a stranger's.
 */
function avalonHeldProbe(
  candidate: AvalonHostCandidate,
  input: {
    readonly probe: (environmentId: EnvironmentId) => AvalonProbe;
    readonly cachedOrgs?: (environmentId: EnvironmentId) => AvalonOrgsListResult | null | undefined;
    readonly previous?: AvalonRouteHost;
  },
): AvalonProbe {
  const { environmentId } = candidate;
  const cached = candidate.connected ? undefined : input.cachedOrgs?.(environmentId);
  // Undefined means the saved directory is still loading (or no cache was wired), so the last
  // ready answer holds until it settles. Null means it was forgotten (sign-out, removal):
  // nothing of who was here holds.
  if (cached === null) return avalonOfflineProbe(null);
  const probe = candidate.connected
    ? input.probe(environmentId)
    : avalonOfflineProbe(cached ?? null);
  const { previous } = input;
  return (probe._tag === "pending" || isTransient(probe)) &&
    previous?._tag === "host" &&
    previous.environmentId === environmentId &&
    previous.probe._tag === "ready"
    ? previous.probe
    : probe;
}

/**
 * Saved host first, unless it isn't Avalon or lacks an identity another host has; a saved host that
 * is down lends its place, unsaved, to a connected one with an identity. Then the first connected
 * host with an identity in catalog order, awaiting earlier probes; then one without. A transient
 * failure never replaces or picks a host.
 */
export function resolveAvalonHost(input: {
  readonly candidates: ReadonlyArray<AvalonHostCandidate>;
  readonly probe: (environmentId: EnvironmentId) => AvalonProbe;
  /** `undefined` while the saved id is still loading. */
  readonly savedHostId: EnvironmentId | null | undefined;
  /** The directory saved at a host's last answer, read only while it is offline (`undefined` while loading). */
  readonly cachedOrgs?: (environmentId: EnvironmentId) => AvalonOrgsListResult | null | undefined;
  /**
   * The last answer. The saved host's directory holds through a reconnect, and a stand-in stays
   * until the saved host is back, not just retrying.
   */
  readonly previous?: AvalonHost;
}): AvalonHost {
  if (input.savedHostId === undefined) return { _tag: "searching" };
  const saved = input.candidates.find((c) => c.environmentId === input.savedHostId);
  let fallback: AvalonHost | null = null;
  if (saved !== undefined) {
    const { previous } = input;
    // Coming to the front, every socket starts over as a first attempt, which looks like a blip:
    // the stand-in holds through its own blip too, and leaves only once it is really down.
    const standIn =
      !saved.connected && previous?._tag === "host" && previous.standInFor === saved.environmentId
        ? input.candidates.find((c) => c.environmentId === previous.environmentId && !c.down)
        : undefined;
    if (previous?._tag === "host" && standIn !== undefined) {
      const probe = input.probe(standIn.environmentId);
      return {
        ...previous,
        connected: standIn.connected,
        probe: standIn.connected && probe._tag === "ready" ? probe : previous.probe,
      };
    }
    if (!saved.connected) {
      // A live host stands in for one that is down, awaiting earlier probes like the search below
      // so it doesn't pick one and switch; a blip shows the saved host's cache.
      let live: AvalonHostCandidate | undefined;
      for (const candidate of saved.down ? input.candidates : []) {
        if (!candidate.connected) continue;
        const tag = input.probe(candidate.environmentId)._tag;
        if (tag === "pending") break;
        if (tag === "ready") {
          live = candidate;
          break;
        }
      }
      if (live !== undefined) {
        return {
          _tag: "host",
          environmentId: live.environmentId,
          connected: true,
          probe: input.probe(live.environmentId),
          standInFor: saved.environmentId,
          ...(saved.off === true ? { usualOff: true as const } : {}),
        };
      }
      return {
        _tag: "host",
        environmentId: saved.environmentId,
        connected: false,
        ...connectingOf(saved),
        probe: avalonHeldProbe(saved, input),
      };
    }
    const probe = avalonHeldProbe(saved, input);
    const host: AvalonHost = {
      _tag: "host",
      environmentId: saved.environmentId,
      connected: true,
      probe,
    };
    if (probe._tag === "noIdentity") fallback = host;
    else if (probe._tag !== "notAvalon") return host;
  }
  for (const candidate of input.candidates) {
    if (!candidate.connected || candidate === saved) continue;
    const probe = input.probe(candidate.environmentId);
    if (probe._tag === "pending") return fallback ?? { _tag: "searching" };
    if (probe._tag === "ready") {
      return { _tag: "host", environmentId: candidate.environmentId, connected: true, probe };
    }
    if (fallback === null && probe._tag !== "notAvalon" && !isTransient(probe)) {
      fallback = { _tag: "host", environmentId: candidate.environmentId, connected: true, probe };
    }
  }
  if (fallback !== null) return fallback;
  return input.candidates.some((candidate) => !candidate.connected)
    ? { _tag: "none", unreachable: true }
    : { _tag: "none" };
}

/**
 * The host for a route that names its environment, such as a deep link to one chat. Every paired
 * host can be Avalon under the same org id, so the route's environment wins over the saved host.
 */
export function resolveAvalonHostAt(input: {
  readonly candidates: ReadonlyArray<AvalonHostCandidate>;
  readonly probe: (environmentId: EnvironmentId) => AvalonProbe;
  readonly environmentId: EnvironmentId;
  readonly cachedOrgs?: (environmentId: EnvironmentId) => AvalonOrgsListResult | null | undefined;
  /** The last answer for this route, whose directory holds through a reconnect. */
  readonly previous?: AvalonRouteHost;
}): AvalonRouteHost {
  const candidate = input.candidates.find((c) => c.environmentId === input.environmentId);
  if (candidate === undefined) return { _tag: "unpaired" };
  const probe = avalonHeldProbe(candidate, input);
  if (!candidate.connected) {
    return {
      _tag: "host",
      environmentId: candidate.environmentId,
      connected: false,
      ...connectingOf(candidate),
      probe,
    };
  }
  if (probe._tag === "notAvalon") return { _tag: "none" };
  return { _tag: "host", environmentId: candidate.environmentId, connected: true, probe };
}

/** What the page on screen says of its host. */
export interface AvalonPageHost {
  /** The host its address names; null on Home, which is the usual host's or its stand-in's. */
  readonly named: EnvironmentId | null;
  /** Settings or an agent's page is open over it, perhaps with something typed. */
  readonly covered: boolean;
}

/**
 * The one host a whole screen belongs to, so the menu and Search never act in another company than
 * the page: the one its address names, whichever is the usual one now. What is open over Home
 * keeps the host it was opened for (`previous`). A host with nothing to show leaves the usual one.
 */
export function avalonHostOnPage(input: {
  readonly usual: AvalonHost;
  readonly page: AvalonPageHost;
  readonly at: (environmentId: EnvironmentId) => AvalonRouteHost;
  readonly previous?: AvalonHost;
}): AvalonHost {
  const { usual, page, previous } = input;
  const held =
    page.covered && previous?._tag === "host" && previous.probe._tag === "ready"
      ? previous.environmentId
      : null;
  const id = page.named ?? held;
  // As the usual host it also says whom it stands in for.
  if (id === null || (usual._tag === "host" && usual.environmentId === id)) return usual;
  const host = input.at(id);
  if (host._tag === "searching") return host;
  if (host._tag !== "host") return usual;
  const waiting = host.probe._tag === "pending" && avalonHostLink(host) !== "offline";
  return host.probe._tag === "ready" || waiting ? host : usual;
}

const connectingOf = (candidate: AvalonHostCandidate) =>
  candidate.down === true ? {} : { connecting: true as const };

/**
 * What is known about reaching a host: `connecting` until an attempt fails, so no screen says
 * offline while a first connection or a lost one's replacement is still under way.
 */
export type AvalonLink = "connecting" | "connected" | "offline";

export function avalonHostLink(host: AvalonRouteHost): AvalonLink {
  if (host._tag === "searching") return "connecting";
  if (host._tag !== "host") return "offline";
  if (host.connected) return "connected";
  return host.connecting === true ? "connecting" : "offline";
}

/**
 * Whether Avalon's host here is one that refused this device's sign-in (`signedOut`), so a screen
 * says to sign in again rather than offline: the saved host, or with no host, any saved one.
 */
export function avalonHostSignedOut(
  host: AvalonHost,
  signedOut: ReadonlyArray<EnvironmentId>,
): boolean {
  if (host._tag === "host") return !host.connected && signedOut.includes(host.environmentId);
  return host._tag === "none" && signedOut.length > 0;
}

/**
 * An offline host's probe, from the directory saved at its last answer, so its cache still knows
 * who is who. Without one it stays pending.
 */
function avalonOfflineProbe(cached: AvalonOrgsListResult | null): AvalonProbe {
  return cached !== null && cached.me.length > 0
    ? { _tag: "ready", orgs: cached }
    : { _tag: "pending" };
}

/** The id worth saving: only a host that answered with an identity, and not a stand-in. */
export function avalonHostIdToSave(host: AvalonHost): EnvironmentId | null {
  return host._tag === "host" && host.probe._tag === "ready" && host.standInFor === undefined
    ? host.environmentId
    : null;
}

/**
 * The line a stand-in host shows, so nobody writes to another host's Avalon unawares; null when the
 * usual host shows or never named this person. Computers are named only to owner level.
 */
export function avalonStandInLine(
  host: AvalonHost,
  labelOf: (environmentId: EnvironmentId) => string | null,
  ownerLevel: boolean,
  usualDirectory: AvalonOrgsListResult | null,
): {
  readonly message: string;
  readonly usual: EnvironmentId;
  readonly shown: EnvironmentId;
} | null {
  // Switched off here on purpose: the person knows, and nothing is wrong.
  if (host._tag !== "host" || host.standInFor === undefined || host.usualOff) return null;
  if (usualDirectory === null || usualDirectory.me.length === 0) return null;
  const label = (environmentId: EnvironmentId) => (ownerLevel ? labelOf(environmentId) : null);
  const shown = label(host.environmentId) ?? "another computer";
  const named = label(host.standInFor);
  // Two machines can share a name; then only "usual" tells them apart.
  const usual = named === null || named === shown ? "Your usual computer" : named;
  return {
    message: `Connected to ${shown}. ${usual} is offline.`,
    usual: host.standInFor,
    shown: host.environmentId,
  };
}

/** The action that makes the computer standing in the usual one, so the line goes for good. */
export const AVALON_USE_THIS_HOST = "Make default";

/** The line once a press on Try again got no answer from the usual computer. */
export const avalonStandInMessage = (message: string, failed: boolean) =>
  failed ? `${message} Still no answer.` : message;

/** Splits a stand-in status message into its primary connection headline and secondary detail. */
export function splitAvalonStandInMessage(message: string): {
  readonly primary: string;
  readonly secondary: string | null;
} {
  const match = message.match(/^(Connected to .+?)\.\s+(.+)$/);
  if (!match) return { primary: message, secondary: null };
  return { primary: `${match[1]}.`, secondary: match[2]! };
}

/**
 * The app's Avalon host and a route's host, one wiring for web and phone. Each app keeps its own
 * offline directory and saved id; `savedHostId` is `undefined` while it loads.
 */
export function makeAvalonHostAtoms(source: {
  readonly catalogValueAtom: Atom.Atom<{ readonly isReady: boolean }>;
  readonly presentationsAtom: Atom.Atom<
    ReadonlyMap<
      EnvironmentId,
      { readonly connection: Pick<EnvironmentConnectionPresentation, "phase" | "error"> }
    >
  >;
  readonly orgs: (request: {
    readonly environmentId: EnvironmentId;
    readonly input: AvalonOrgsListInput;
  }) => Atom.Atom<AsyncResult.AsyncResult<AvalonOrgsListResult, unknown>>;
  readonly rememberOrgs?: (environmentId: EnvironmentId, orgs: AvalonOrgsListResult) => void;
  readonly cachedOrgs: (
    get: Atom.AtomContext,
  ) => (environmentId: EnvironmentId) => AvalonOrgsListResult | null | undefined;
  readonly savedHostId: (get: Atom.AtomContext) => EnvironmentId | null | undefined;
  /** Called before the saved host's first probe, so an outage there keeps it, not hides Avalon. */
  readonly markKnown: (environmentId: EnvironmentId) => void;
}) {
  const candidates = (get: Atom.AtomContext) =>
    [...get(source.presentationsAtom)].map(([environmentId, presentation]) =>
      avalonHostCandidate(environmentId, presentation.connection),
    );
  const probe = (get: Atom.AtomContext) => (environmentId: EnvironmentId) => {
    const result = get(source.orgs({ environmentId, input: {} }));
    if (result._tag === "Success") source.rememberOrgs?.(environmentId, result.value);
    return classifyAvalonProbe(result);
  };
  const hostAtom: Atom.Atom<AvalonHost> = Atom.make((get): AvalonHost => {
    if (!get(source.catalogValueAtom).isReady) return { _tag: "searching" };
    const savedHostId = source.savedHostId(get);
    if (savedHostId) source.markKnown(savedHostId);
    return resolveAvalonHost({
      candidates: candidates(get),
      savedHostId,
      probe: probe(get),
      cachedOrgs: source.cachedOrgs(get),
      ...Option.match(get.self<AvalonHost>(), {
        onNone: () => ({}),
        onSome: (previous) => ({ previous }),
      }),
    });
  }).pipe(Atom.withLabel("avalon:host"));

  const hostAtAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AvalonRouteHost => {
      if (!get(source.catalogValueAtom).isReady) return { _tag: "searching" };
      return resolveAvalonHostAt({
        candidates: candidates(get),
        environmentId,
        probe: probe(get),
        cachedOrgs: source.cachedOrgs(get),
        ...Option.match(get.self<AvalonRouteHost>(), {
          onNone: () => ({}),
          onSome: (previous) => ({ previous }),
        }),
      });
    }).pipe(Atom.withLabel(`avalon:host:${environmentId}`)),
  );
  return { hostAtom, hostAtAtom };
}
