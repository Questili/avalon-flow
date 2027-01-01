import { avalonIsLocalOnlyHost } from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { mSource, msg, type M } from "gt-i18n";
import {
  avalonLeftEverything,
  avalonSignOutGroup,
  type AvalonExitCandidate,
} from "./avalonDeviceGroup.ts";

export { avalonLeftEverything, avalonSignOutGroup, type AvalonExitCandidate };

/** What an Avalon client calls the thing it runs on, in sentences about that device. */
export type AvalonDevice = "browser" | "phone";

/** Sentences both clients say about the device they run on and the server it is paired with. */
export const AVALON_DEVICE_COPY = {
  pairAgain: "Pair it again with the server that runs Avalon Flow.",
  cantAct: (device: AvalonDevice, act: "answer" | "confirm") =>
    `This ${device} can't ${act} here. Pair it again with the server that runs Avalon Flow.`,
  unknownEnvironment: (device: AvalonDevice) =>
    `That thread is on an environment this ${device} doesn't know.`,
  /** The phone keeps chats on the device for offline reading; leaving removes them. */
  leave: (device: AvalonDevice) =>
    `You'll be signed out on this ${device}${device === "phone" ? " and its chats will be removed from it" : ""}. To come back, ask your team for a new join link: it brings back your chats and tasks.`,
} as const;

/**
 * Who is signing out, by where their phone can be removed: `owner` paired it from T3 Code;
 * `coOwner` joined with a link and may remove their own devices; `teammate` joined with a link.
 */
export type AvalonPhoneLeaver = "owner" | "coOwner" | "teammate";

/** "A", "A and B", "A, B and C". */
const avalonNameList = (names: ReadonlyArray<string>) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

const stopPhoneAlerts = {
  teammate: msg("Ask your team owner to remove this phone from your devices."),
  coOwner: msg("On another device, open Your devices and remove this phone."),
  owner: msg("On another device, open Your devices and remove this phone."),
} as const;

/** What the phone's "This phone" page says about the computers and teams it holds. */
export const AVALON_THIS_PHONE_COPY = {
  title: "This phone",
  yourAvalon: "Your Avalon Flow",
  yourAvalonFooter: "The computer your Avalon Flow runs on. This phone talks to it directly.",
  otherTeams: "Other teams on this phone",
  about: "About",
  signOut: (team: string) => `Sign out of ${team}`,
  signOutTitle: (team: string) => `Sign out of ${team}?`,
  /** `teammate` came in with a join link, so only a new one brings them back. */
  signOutDetail: (input: {
    readonly team: string;
    /** Every computer this phone holds for the team, the pressed one first. */
    readonly computers: ReadonlyArray<string>;
    readonly teammate: boolean;
    /** The owner's way back in, said in place of the usual last line (`avalonOwnerSignOutDetail`). */
    readonly comeBack?: string;
  }) =>
    `${
      input.computers.length > 1
        ? `This phone signs out of ${input.team} on every computer it holds for it, ${avalonNameList(input.computers)}, and removes the chats they hold.`
        : `This phone signs out of ${input.team} on ${input.computers[0]} and removes the chats it holds.`
    } ${
      input.comeBack ??
      (input.teammate
        ? "To come back, ask your team owner for a new join link: it brings back your chats and tasks."
        : `To come back, connect this phone again from ${input.computers[0]}.`)
    }`,
  offlineWarning: (leaver: AvalonPhoneLeaver, resolve: M = mSource) =>
    `${resolve(msg("This phone may still get alerts."))} ${resolve(stopPhoneAlerts[leaver])}`,
  stillNotifiesTitle: (team: string) => msg`${{ team }} may still notify this phone`,
  stillNotifiesDetail: (
    input: {
      readonly computers: ReadonlyArray<string>;
      readonly leaver: AvalonPhoneLeaver;
    },
    resolve: M = mSource,
  ) => {
    const names = avalonNameList(input.computers);
    const status = resolve(
      msg`You're signed out on this phone. ${{ names }} didn't confirm that alerts stopped.`,
    );
    return `${status} ${resolve(stopPhoneAlerts[input.leaver])}`;
  },
  /** The host couldn't be reached to sign this phone out there. */
  stillListedTitle: msg("This phone is still listed"),
  stillListed: {
    owner: msg(
      "This phone couldn't reach your team's Avalon Flow to sign out there. It stays under Your devices, and may still get alerts, until you remove it there from another device.",
    ),
    coOwner: msg(
      "This phone couldn't reach your team's Avalon Flow to sign out there. It stays under Your devices, and may still get alerts, until you remove it there from another device.",
    ),
    teammate: msg(
      "This phone couldn't reach your team's Avalon Flow to sign out there. It stays under your devices, and may still get alerts, until your team owner removes it.",
    ),
  },
  forget: "Forget",
  forgetTitle: (computer: string) => `Forget ${computer}?`,
  forgetDetail:
    "This phone stops trying to reach it and removes the chats it holds from it. To use it again, connect this phone to it again.",
} as const;

/** What else stops working with the browser session a switch ends; null when nothing does. */
export function avalonSwitchEndsCopy(
  ends: {
    readonly keysMade?: number | undefined;
    readonly invitesMade?: number | undefined;
  } | null,
) {
  const keys = (ends?.keysMade ?? 0) > 0;
  const invites = (ends?.invitesMade ?? 0) > 0;
  if (keys && invites)
    return msg("Coding agent keys and unused invite links made in this browser stop working too.");
  if (keys) return msg("Coding agent keys made in this browser stop working too.");
  return invites ? msg("Unused invite links made in this browser stop working too.") : null;
}

/**
 * The question a join link asks on a device already signed in to that Avalon as a person. `next` is
 * whom the link is for, which the host tells only a browser signed in there, so a phone's question
 * never names them.
 */
export const avalonJoinSwitchCopy = (
  signedIn: string | null,
  device: AvalonDevice = "phone",
  next: string | null = null,
) =>
  ({
    title:
      device === "browser" && signedIn !== null && next !== null
        ? msg`Switch this browser from ${{ signedIn }} to ${{ next }}?`
        : signedIn === null
          ? device === "phone"
            ? msg("Switch who uses this phone?")
            : msg("Switch who uses this browser?")
          : device === "phone"
            ? msg`Switch this phone from ${{ signedIn }}?`
            : msg`Switch this browser from ${{ signedIn }}?`,
    detail:
      signedIn === null
        ? device === "phone"
          ? msg(
              "This link signs in the person it was made for. Whoever is signed in now is signed out on this phone. The chats it holds and anything not sent yet are removed.",
            )
          : msg(
              "This link signs in the person it was made for. Whoever is signed in now is signed out on this browser. Anything typed here but not sent is removed.",
            )
        : device === "phone"
          ? msg`This link signs in the person it was made for. ${{ signedIn }} is signed out on this phone. The chats it holds and anything not sent yet are removed.`
          : msg`${{ signedIn }} is signed out on this browser. Anything typed here but not sent is removed.`,
    already:
      device === "browser" && signedIn !== null && next !== null
        ? msg`This browser is signed in as ${{ signedIn }}. This link is for ${{ next }}.`
        : signedIn === null
          ? device === "phone"
            ? msg(
                "This phone is signed in to your team's Avalon Flow. If this link is for someone else, you can sign in with it instead.",
              )
            : msg(
                "This browser is signed in to your team's Avalon Flow. If this link is for someone else, you can sign in with it instead.",
              )
          : device === "phone"
            ? msg`This phone is signed in to your team's Avalon Flow as ${{ signedIn }}. If this link is for someone else, you can sign in with it instead.`
            : msg`This browser is signed in to your team's Avalon Flow as ${{ signedIn }}. If this link is for someone else, you can sign in with it instead.`,
    /** The link is the signed-in person's own, so there is nobody to switch to. */
    own: (name: string) =>
      msg`This browser is already signed in as ${{ name }}, and this link is for the same person. It still works: open it on the phone or browser you want to add.`,
    action: msg("Switch"),
  }) as const;

/** Shared standing titles, details and actions shown before spending a join link. */
export const avalonJoinStandingCopy = (device: AvalonDevice) =>
  ({
    alreadyInTitle: msg("You're already in"),
    fullAccessTitle:
      device === "phone"
        ? msg("This phone already has full access")
        : msg("This browser already has full access"),
    fullAccessDetail: msg(
      "It's already connected to this Avalon Flow, so it doesn't need a join link.",
    ),
    conflictDetail:
      device === "phone"
        ? msg("This phone is already signed in to Avalon Flow, so this join link wasn't used.")
        : msg("This browser is already signed in to Avalon Flow, so this join link wasn't used."),
    openChats: msg("Open chats"),
    signInInstead: msg("Sign in with this link instead"),
    cancel: msg("Cancel"),
  }) as const;

/** One computer this phone holds, as Avalon last knew it there. */
export interface AvalonHeldComputer<Id extends string = string> {
  readonly environmentId: Id;
  /** The computer's name as it calls itself. */
  readonly label: string;
  /** The company and person it answered with, live or last saved; null when it never answered. */
  readonly identity: { readonly orgId: string; readonly personId: string } | null;
  /** It answered this phone as Avalon just now. */
  readonly answering: boolean;
  /** Verified HTTP(S) origins this pairing reaches; required before treating another pairing as the same host. */
  readonly origins?: ReadonlyArray<string> | undefined;
}

const verifiedOriginsOf = (
  origins: ReadonlyArray<string> | undefined,
  requireHttps: boolean,
): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const raw of origins ?? []) {
    try {
      const parsed = new URL(raw);
      const schemeOk = requireHttps
        ? parsed.protocol === "https:"
        : parsed.protocol === "http:" || parsed.protocol === "https:";
      if (schemeOk && !avalonIsLocalOnlyHost(parsed.hostname)) {
        out.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origins.
    }
  }
  return out;
};

/**
 * The held computers a newer pairing of the same Avalon replaced: one that is not answering while
 * another pairing, with the same computer name, company, person, and a verified shared endpoint
 * origin, answers. Default bootstrap org ids (`kin-default`) collide across unrelated hosts, so an
 * offline host with a distinct or unverified endpoint is never auto-forgotten.
 */
export function avalonReplacedComputers<Id extends string>(
  held: ReadonlyArray<AvalonHeldComputer<Id>>,
): ReadonlyArray<Id> {
  const sameAvalon = (a: AvalonHeldComputer<Id>, b: AvalonHeldComputer<Id>) => {
    if (
      a.label !== b.label ||
      a.identity === null ||
      b.identity === null ||
      a.identity.orgId !== b.identity.orgId ||
      a.identity.personId !== b.identity.personId
    )
      return false;
    // Default bootstrap org/owner ids are shared by every fresh host, so require a matching HTTPS
    // origin (not a reusable LAN IP or unverified relay) before concluding both point at one host.
    const defaultIdentity =
      a.identity.orgId === STORED_ID.defaultOrg || a.identity.personId === STORED_ID.defaultOwner;
    const aOrigins = verifiedOriginsOf(a.origins, defaultIdentity);
    if (aOrigins.size === 0) return false;
    const bOrigins = verifiedOriginsOf(b.origins, defaultIdentity);
    for (const origin of aOrigins) {
      if (bOrigins.has(origin)) return true;
    }
    return false;
  };
  return held
    .filter(
      (old) =>
        !old.answering &&
        held.some(
          (newer) =>
            newer.environmentId !== old.environmentId && newer.answering && sameAvalon(old, newer),
        ),
    )
    .map((old) => old.environmentId);
}

/**
 * The computers that carry a "Sign out of <team>": one per team, the one Avalon opens on first, then
 * a connected one. A row that isn't connected and never named its team is no team to leave, so
 * it offers Forget instead.
 */
export function avalonSignOutExits<Id extends string>(
  computers: ReadonlyArray<AvalonExitCandidate<Id>>,
  host: Id | null,
): ReadonlyArray<Id> {
  const rank = (one: AvalonExitCandidate<Id>) =>
    one.environmentId === host ? 0 : one.connected ? 1 : 2;
  const teamOf = (one: AvalonExitCandidate<Id>) => one.team ?? one.label;
  return computers
    .filter((one) => one.environmentId === host || one.team !== null || one.connected)
    .sort((a, b) => rank(a) - rank(b))
    .filter((one, index, all) => all.findIndex((other) => teamOf(other) === teamOf(one)) === index)
    .map((one) => one.environmentId);
}

/**
 * Whether a held computer's row offers Forget, which lets go of that computer alone: any row
 * without its team's Sign out, and the one with it while the phone holds another computer for
 * that team, so one connection can go and the rest stay.
 */
export function avalonForgetsAlone<Id extends string>(
  computers: ReadonlyArray<AvalonExitCandidate<Id>>,
  exits: ReadonlyArray<Id>,
  environmentId: Id,
): boolean {
  return !exits.includes(environmentId) || avalonSignOutGroup(computers, environmentId).length > 1;
}

/**
 * Who this phone is signed in as on the Avalon a join link points at, from that host's directory;
 * null when the host never said, so the question asks without a name rather than guess one.
 */
export function avalonJoinSignedInAs(
  me: ReadonlyArray<{ readonly displayName?: string | undefined }> | null,
): string | null {
  const name = me?.[0]?.displayName?.trim() ?? "";
  return name === "" ? null : name;
}
