import {
  AVALON_WORK_RPC_SCOPES,
  avalonOwnerLevel,
  sessionGrantsScope,
  sessionIsChatOnly,
  type AuthEnvironmentScope,
  type EnvironmentId,
  type AvalonPersonAccess,
  type AvalonShell,
  type SessionGrantInput,
} from "@t3tools/contracts";
import {
  avalonDestinations,
  type AvalonDestination,
  type AvalonPlacesRefused,
} from "./avalonNavigation.ts";
import { avalonSectionOn, type AvalonListSectionId } from "./avalonShell.ts";
import { msg } from "gt-i18n";
import type { ConnectionAttemptError } from "../connection/model.ts";
import {
  inspectAvalonJoinLink,
  readAvalonJoinLink,
  type AvalonJoinLinkRead,
} from "@t3tools/shared/avalonJoinLink";

/** A join link a teammate gave the app, and the address it points at, shown before joining. */
export interface AvalonJoinTarget {
  readonly link: string;
  readonly address: string;
}

/** The join link in what was pasted, scanned or opened; null when there is none. */
export function avalonJoinTarget(text: string): AvalonJoinTarget | null {
  const link = readAvalonJoinLink(text);
  return link === null ? null : { link, address: new URL(link).host };
}

/**
 * Whether a browser opening a join link should offer the phone app before spending the link.
 * iPadOS reports itself as a Mac, so an iPad joins in the browser like a computer does.
 */
export function avalonJoinOffersApp(userAgent: string): boolean {
  return /iPhone|iPod|Android/i.test(userAgent);
}

export interface AvalonJoinSavedEnvironment {
  readonly environmentId: EnvironmentId;
  readonly httpBaseUrls: ReadonlyArray<string>;
  readonly chatOnly: boolean;
  readonly connected: boolean;
}

/**
 * Where this device already stands with the Avalon a link points at, asked before the single-use
 * link is spent. `member` is a signed-in teammate; one whose access ended is `new`, so the link
 * signs them back in. `fullAccess` must never be swapped for a teammate's chat-only session.
 */
export type AvalonJoinStanding =
  | { readonly _tag: "new" }
  | { readonly _tag: "member"; readonly environmentId: EnvironmentId }
  | { readonly _tag: "fullAccess"; readonly environmentId: EnvironmentId };

const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : null);

export function avalonJoinStanding(
  target: AvalonJoinTarget,
  saved: ReadonlyArray<AvalonJoinSavedEnvironment>,
): AvalonJoinStanding {
  const origin = originOf(target.link);
  const match = saved.find((environment) =>
    environment.httpBaseUrls.some((url) => originOf(url) === origin),
  );
  if (match === undefined) return { _tag: "new" };
  if (!match.chatOnly) return { _tag: "fullAccess", environmentId: match.environmentId };
  return match.connected ? { _tag: "member", environmentId: match.environmentId } : { _tag: "new" };
}

/**
 * Where this browser already stands with the host an invite link points at, asked before the
 * single-use link is spent. An unauthenticated or expired session is `new`; a teammate's chat-only
 * session is `member`; any other authenticated session is `fullAccess` and must never be swapped.
 */
export type AvalonBrowserJoinStanding = "new" | "member" | "fullAccess";

export function avalonBrowserJoinStanding(
  session: SessionGrantInput | null,
): AvalonBrowserJoinStanding {
  if (session === null || !session.authenticated) return "new";
  return sessionIsChatOnly(session) ? "member" : "fullAccess";
}

const AVALON_JOIN_NO_LINK = msg(
  "That doesn't look like a join link. Paste the whole link your team sent you.",
);
const AVALON_JOIN_AMBIGUOUS = msg("There is more than one link here. Paste just the join link.");
const AVALON_JOIN_INSECURE = msg(
  "That link starts with http://, so it isn't safe to sign in with. Ask whoever sent it for a link that starts with https://.",
);

/** An opened join link that is cut short or changed, so there is nothing to paste instead. */
export const AVALON_JOIN_LINK_BROKEN = msg(
  "This link is cut short or has been changed. Open the whole link your team sent you, or ask them for a new one.",
);

export function avalonJoinReadProblem(tag: Exclude<AvalonJoinLinkRead["_tag"], "Link">): string {
  if (tag === "Ambiguous") return AVALON_JOIN_AMBIGUOUS;
  if (tag === "Insecure") return AVALON_JOIN_INSECURE;
  return AVALON_JOIN_NO_LINK;
}

type AvalonJoinKnown = Exclude<AvalonJoinStanding, { readonly _tag: "new" }>;
type AvalonJoinStandingOf = (target: AvalonJoinTarget) => AvalonJoinStanding;

/**
 * What the phone's join form shows for a link that was opened or scanned. It only fills the form:
 * the person sees which host the link names before Join sends its secret there.
 */
export function avalonJoinArrived(
  text: string,
  standingOf: AvalonJoinStandingOf,
): { readonly problem: string | null; readonly standing: AvalonJoinKnown | null } {
  if (text.trim() === "") return { problem: null, standing: null };
  const read = inspectAvalonJoinLink(text);
  if (read._tag !== "Link") return { problem: avalonJoinReadProblem(read._tag), standing: null };
  const found = standingOf({ link: read.url, address: new URL(read.url).host });
  return { problem: null, standing: found._tag === "new" ? null : found };
}

/** What pressing Join does: only a link for a host this phone isn't in yet is spent. */
export function avalonJoinPressed(
  text: string,
  standingOf: AvalonJoinStandingOf,
):
  | { readonly _tag: "problem"; readonly problem: string }
  | { readonly _tag: "known"; readonly standing: AvalonJoinKnown }
  | { readonly _tag: "redeem"; readonly target: AvalonJoinTarget } {
  const read = inspectAvalonJoinLink(text);
  if (read._tag !== "Link") return { _tag: "problem", problem: avalonJoinReadProblem(read._tag) };
  const target = { link: read.url, address: new URL(read.url).host };
  const found = standingOf(target);
  return found._tag === "new" ? { _tag: "redeem", target } : { _tag: "known", standing: found };
}

export const AVALON_JOIN_UNREACHABLE =
  "Couldn't reach your team's Avalon Flow. Check your connection and try again. If it still won't open, ask your team for a new link.";
/**
 * What a teammate's browser or phone says once their access ended, wherever Avalon finds it out;
 * `left` when they left the team themselves from this device.
 */
export const avalonAccessEndedCopy = (device: "browser" | "phone", left = false) =>
  left
    ? ({
        title: msg("You left this team"),
        detail:
          device === "phone"
            ? msg(
                "This phone is signed out of your team's Avalon Flow. To come back, ask whoever runs it for a new join link: opening it brings you back with your chats and tasks.",
              )
            : msg(
                "This browser is signed out of your team's Avalon Flow. To come back, ask whoever runs it for a new join link: opening it brings you back with your chats and tasks.",
              ),
        action: msg("Join with a new link"),
      } as const)
    : ({
        title: msg("Your access to Avalon Flow has ended"),
        detail:
          device === "phone"
            ? msg(
                "Whoever runs your team's Avalon Flow removed your access or signed this phone out. Ask them for a new join link: opening it brings you back with your chats and tasks.",
              )
            : msg(
                "Whoever runs your team's Avalon Flow removed your access or signed this browser out. Ask them for a new join link: opening it brings you back with your chats and tasks.",
              ),
        action: msg("Join with a new link"),
      } as const);
export const AVALON_JOIN_UPDATE_APP =
  "Update this app to join your team's Avalon Flow, then try again.";

/** After a join that the link itself refused (used or expired): the way back to pasting a new one. */
export const AVALON_JOIN_NEW_LINK = "I have a new link";

/** Whether a failed join was the link's own refusal, so a new link is what helps. */
export const avalonJoinNeedsNewLink = (problem: string | null) =>
  problem !== null &&
  problem !== AVALON_JOIN_NO_LINK &&
  problem !== AVALON_JOIN_AMBIGUOUS &&
  problem !== AVALON_JOIN_INSECURE &&
  problem !== AVALON_JOIN_UNREACHABLE &&
  problem !== AVALON_JOIN_UPDATE_APP &&
  problem !== AVALON_JOIN_FAILED;

/** The one banner on Chats right after joining: the name the team gave, to keep or change. */
export const AVALON_JOINED = {
  banner: (name: string) => `Joined as ${name}`,
  keep: "Keep this name",
  change: "Change name",
} as const;

/** First-join setup prompt: confirm name and add a photo before landing in Chats. */
export const AVALON_JOIN_SETUP = {
  title: msg("Set up your profile"),
  subtitle: msg("Confirm your name and add a photo so your team recognizes you."),
  nameLabel: msg("Your name"),
  namePlaceholder: msg("Enter your name"),
  nameRequired: msg("Enter your name."),
  addPhoto: msg("Add photo"),
  changePhoto: msg("Change photo"),
  continue: msg("Continue"),
  skip: msg("Skip"),
} as const;
export const AVALON_JOIN_FAILED =
  "Couldn't join. Try again, or ask your team for a new link if it keeps happening.";

/**
 * What a teammate reads when joining fails. A spent link keeps the sentence the connection layer
 * wrote for it; every other failure is retold here, because those are written for an owner pairing
 * a computer.
 */
export function avalonJoinFailureMessage(error: unknown): string {
  if (typeof error !== "object" || error === null || !("_tag" in error)) return AVALON_JOIN_FAILED;
  if (error._tag === "ConnectionTransientError") return AVALON_JOIN_UNREACHABLE;
  if (error._tag !== "ConnectionBlockedError" || !("reason" in error)) return AVALON_JOIN_FAILED;
  if (error.reason === "unsupported") return AVALON_JOIN_UPDATE_APP;
  return error.reason === "authentication" && "detail" in error && typeof error.detail === "string"
    ? error.detail
    : AVALON_JOIN_FAILED;
}

/**
 * The saved environments whose session is a teammate's. A session answers for itself once it is
 * known; until then the device's last answer stands, so a cold start offline keeps its shape.
 */
export function avalonChatOnlyEnvironments(input: {
  readonly saved: ReadonlyArray<EnvironmentId>;
  readonly session: (environmentId: EnvironmentId) => SessionGrantInput | null;
  readonly remembered: ReadonlySet<EnvironmentId>;
}): ReadonlyArray<EnvironmentId> {
  return input.saved.filter((environmentId) => {
    const session = input.session(environmentId);
    return session === null ? input.remembered.has(environmentId) : sessionIsChatOnly(session);
  });
}

/** `chatOnly` when every environment on the device is a teammate's: the app is then only Avalon. */
export type AvalonAppShell = "loading" | "coding" | "chatOnly";

export function avalonAppShell(input: {
  /** False until the saved environments and the remembered answers have loaded. */
  readonly ready: boolean;
  readonly saved: number;
  readonly chatOnly: number;
}): AvalonAppShell {
  if (!input.ready) return "loading";
  return input.saved > 0 && input.chatOnly === input.saved ? "chatOnly" : "coding";
}

/** Only a host rejection of the session itself ends access, not a proof or device failure. */
export function avalonAccessEnded(
  connection: {
    readonly phase: string;
    readonly lastFailure: ConnectionAttemptError | null;
  } | null,
): boolean {
  return (
    connection !== null &&
    connection.phase === "blocked" &&
    connection.lastFailure?._tag === "ConnectionBlockedError" &&
    connection.lastFailure.sessionCredentialRejected === true
  );
}

const grants = (session: SessionGrantInput | null) => (scope: AuthEnvironmentScope) =>
  session !== null && sessionGrantsScope(session, scope);

export type AvalonHomeTab = "chats" | "work" | "team" | "memory" | "settings";

/** A tab of the phone's dock, distinct even when a space and a list share an id. */
export type AvalonDockTab = AvalonDestination | "deals" | AvalonListSectionId | `space:${string}`;

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export type AvalonDockRefused = AvalonPlacesRefused;

/** The dock for a session: `avalonDestinations`, with Work read from the session's grant. */
export function avalonDockTabs(
  session: SessionGrantInput | null,
  ownerLevel: boolean,
  refused: AvalonDockRefused,
  reaches: AvalonPlaceReach | null = null,
): ReadonlyArray<AvalonDockTab> {
  return avalonDestinations({
    work: grants(session)(AVALON_WORK_RPC_SCOPES["avalon.work.list"]),
    ownerLevel,
    refused,
    reaches,
  });
}

/**
 * Which places someone besides the owner reaches: switched on for them, while the company has that
 * place's section on. Leading a project opens none. Their own switches stay as set while it is off.
 */
export type AvalonPlaceReach = AvalonDockRefused;
export function avalonPlaceReach(
  me: {
    readonly places?: AvalonDockRefused | undefined;
    readonly shell?: AvalonShell | undefined;
  } | null,
): AvalonPlaceReach | null {
  if (me === null || me.places === undefined) return null;
  return {
    money: avalonSectionOn(me.shell, "money") && me.places.money,
    clients: avalonSectionOn(me.shell, "clients") && me.places.clients,
  };
}

/**
 * What the viewer may reach, as one string: their kind, places and led projects. A read keyed on it
 * asks again the moment the owner switches a place, in either direction.
 */
export function avalonViewerReachKey(me: {
  readonly access?: AvalonPersonAccess | undefined;
  readonly places?: AvalonDockRefused | undefined;
  readonly leads?: ReadonlyArray<{ readonly recordId: string }> | undefined;
}): string {
  const places = me.places === undefined ? "" : `${+me.places.money}${+me.places.clients}`;
  const leads = (me.leads ?? []).map((lead) => lead.recordId).sort();
  return `${me.access ?? ""}:${places}:${leads.join(",")}`;
}

/**
 * Whether the viewer runs the company here: their stored kind once the host has said, and until
 * then a session with more than chat (the owner's own) is taken for the owner's.
 */
export function avalonViewerOwnerLevel(
  access: AvalonPersonAccess | null,
  session: SessionGrantInput | null,
): boolean {
  if (access !== null) return avalonOwnerLevel(access);
  return session !== null && session.authenticated && !sessionIsChatOnly(session);
}

/**
 * The tabs of an Avalon-only home, in order: a tab whose page the host would refuse is never offered.
 * A member gets chats, work and settings; the owner and a co-owner also team and memory.
 */
export function avalonHomeTabs(
  session: SessionGrantInput | null,
  ownerLevel: boolean,
): ReadonlyArray<AvalonHomeTab> {
  const allowed = grants(session);
  return [
    "chats",
    ...(allowed(AVALON_WORK_RPC_SCOPES["avalon.work.list"]) ? (["work"] as const) : []),
    ...(ownerLevel ? (["team", "memory"] as const) : []),
    "settings",
  ];
}
