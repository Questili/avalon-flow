import { mFallback, msg, type M } from "gt-i18n";

/** What a Kin client calls the thing it runs on, in sentences about that device. */
export type KinDevice = "browser" | "phone";

/** Sentences both clients say about the device they run on and the server it is paired with. */
export const KIN_DEVICE_COPY = {
  leaveTeam: "Leave this team",
  leaveTeamTitle: "Leave this team?",
  pairAgain: "Pair it again with the server that runs Avalon Flow.",
  cantAct: (device: KinDevice, act: "answer" | "confirm") =>
    `This ${device} can't ${act} here. Pair it again with the server that runs Avalon Flow.`,
  unknownEnvironment: (device: KinDevice) =>
    `That thread is on an environment this ${device} doesn't know.`,
  /** The phone keeps chats on the device for offline reading; leaving removes them. */
  leave: (device: KinDevice) =>
    `You'll be signed out on this ${device}${device === "phone" ? " and its chats will be removed from it" : ""}. To come back, ask your team for a new join link: it brings back your chats and tasks.`,
} as const;

/**
 * Who is signing out, by where their phone can be removed: `owner` paired it from T3 Code;
 * `coOwner` joined with a link and may remove their own devices; `teammate` joined with a link.
 */
export type KinPhoneLeaver = "owner" | "coOwner" | "teammate";

/** "A", "A and B", "A, B and C". */
const kinNameList = (names: ReadonlyArray<string>) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

const stopPhoneAlerts = {
  teammate: msg("Ask your team owner to remove this phone from your devices."),
  coOwner: msg("On another device, open Your devices and remove this phone."),
  owner: msg("On another device, open Your devices and remove this phone."),
} as const;

/** What the phone's "This phone" page says about the computers and teams it holds. */
export const KIN_THIS_PHONE_COPY = {
  title: "This phone",
  yourKin: "Your Avalon Flow",
  yourKinFooter: "The computer your Avalon Flow runs on. This phone talks to it directly.",
  otherTeams: "Other teams on this phone",
  about: "About",
  signOut: (team: string) => `Sign out of ${team}`,
  signOutTitle: (team: string) => `Sign out of ${team}?`,
  /**
   * The host signs this phone's session out, which keeps its key out until someone lets it back in;
   * `teammate` came in with a join link, so they also need a new one.
   */
  signOutDetail: (input: {
    readonly team: string;
    /** Every computer this phone holds for the team, the pressed one first. */
    readonly computers: ReadonlyArray<string>;
    readonly teammate: boolean;
    /** The owner's way back in, said in place of the usual last line (`kinOwnerSignOutDetail`). */
    readonly comeBack?: string;
  }) =>
    `${
      input.computers.length > 1
        ? `This phone signs out of ${input.team} on every computer it holds for it, ${kinNameList(input.computers)}, and removes the chats they hold.`
        : `This phone signs out of ${input.team} on ${input.computers[0]} and removes the chats it holds.`
    } ${
      input.comeBack ??
      (input.teammate
        ? "This phone is then kept out: to come back, ask your team owner to let it back in from your page in Team and send you a new join link, which brings back your chats and tasks."
        : `This phone is then kept out: to come back, let it back in under Your devices on another device, then connect it again from ${input.computers[0]}.`)
    }`,
  offlineWarning: (leaver: KinPhoneLeaver, resolve: M = mFallback) =>
    `${resolve(msg("This phone may still get alerts."))} ${resolve(stopPhoneAlerts[leaver])}`,
  stillNotifiesTitle: (team: string) => msg`${{ team }} may still notify this phone`,
  stillNotifiesDetail: (
    input: {
      readonly computers: ReadonlyArray<string>;
      readonly leaver: KinPhoneLeaver;
    },
    resolve: M = mFallback,
  ) => {
    const names = kinNameList(input.computers);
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

/** The question a join link asks on a device already signed in to that Kin as a person. */
export const kinJoinSwitchCopy = (signedIn: string | null, device: KinDevice = "phone") =>
  ({
    title:
      signedIn === null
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
              "This link signs in the person it was made for. Whoever is signed in now is signed out on this phone, and the chats it holds are removed.",
            )
          : msg(
              "This link signs in the person it was made for. Whoever is signed in now is signed out on this browser.",
            )
        : device === "phone"
          ? msg`This link signs in the person it was made for. ${{ signedIn }} is signed out on this phone, and the chats it holds are removed.`
          : msg`This link signs in the person it was made for. ${{ signedIn }} is signed out on this browser.`,
    already:
      signedIn === null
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
    action: msg("Switch"),
  }) as const;

/** Shared standing titles, details and actions shown before spending a join link. */
export const kinJoinStandingCopy = (device: KinDevice) =>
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

/** One computer this phone holds, as Kin last knew it there. */
export interface KinHeldComputer<Id extends string = string> {
  readonly environmentId: Id;
  /** The computer's name as it calls itself. */
  readonly label: string;
  /** The company and person it answered with, live or last saved; null when it never answered. */
  readonly identity: { readonly orgId: string; readonly personId: string } | null;
  /** It answered this phone as Kin just now. */
  readonly answering: boolean;
}

/**
 * The held computers a newer pairing of the same Kin replaced: one that is not answering while
 * another pairing, with the same computer name, company and person, answers. Being unreachable
 * alone never counts, so a computer that is only off for now stays.
 */
export function kinReplacedComputers<Id extends string>(
  held: ReadonlyArray<KinHeldComputer<Id>>,
): ReadonlyArray<Id> {
  const sameKin = (a: KinHeldComputer<Id>, b: KinHeldComputer<Id>) =>
    a.label === b.label &&
    a.identity !== null &&
    b.identity !== null &&
    a.identity.orgId === b.identity.orgId &&
    a.identity.personId === b.identity.personId;
  return held
    .filter(
      (old) =>
        !old.answering &&
        held.some(
          (newer) =>
            newer.environmentId !== old.environmentId && newer.answering && sameKin(old, newer),
        ),
    )
    .map((old) => old.environmentId);
}

/** A computer This phone lists, as its Sign out sees it. */
export interface KinExitCandidate<Id extends string = string> {
  readonly environmentId: Id;
  readonly label: string;
  /** The team it answered with, live or last saved; null when it never said. */
  readonly team: string | null;
  readonly connected: boolean;
}

/**
 * The computers that carry a "Sign out of <team>": one per team, the one Kin opens on first, then
 * a connected one. A row that isn't connected and never named its team is no team to leave, so
 * it offers Forget instead.
 */
export function kinSignOutExits<Id extends string>(
  computers: ReadonlyArray<KinExitCandidate<Id>>,
  host: Id | null,
): ReadonlyArray<Id> {
  const rank = (one: KinExitCandidate<Id>) =>
    one.environmentId === host ? 0 : one.connected ? 1 : 2;
  const teamOf = (one: KinExitCandidate<Id>) => one.team ?? one.label;
  return computers
    .filter((one) => one.environmentId === host || one.team !== null || one.connected)
    .sort((a, b) => rank(a) - rank(b))
    .filter((one, index, all) => all.findIndex((other) => teamOf(other) === teamOf(one)) === index)
    .map((one) => one.environmentId);
}

/** Every computer the phone `held` is in `left`: the phone has no team now and starts over at Welcome. */
export const kinLeftEverything = <Id extends string>(
  held: ReadonlyArray<Id>,
  left: ReadonlyArray<Id>,
) => held.every((id) => left.includes(id));

/**
 * What one "Sign out of <team>" leaves: every computer this phone holds for that team, the pressed
 * one first. Leaving only that one would hand its Sign out to the next copy of the team.
 */
export function kinSignOutGroup<Id extends string>(
  computers: ReadonlyArray<KinExitCandidate<Id>>,
  exitId: Id,
): ReadonlyArray<Id> {
  const exit = computers.find((one) => one.environmentId === exitId);
  if (exit === undefined) return [];
  const teamOf = (one: KinExitCandidate<Id>) => one.team ?? one.label;
  return [
    exitId,
    ...computers
      .filter((one) => one.environmentId !== exitId && teamOf(one) === teamOf(exit))
      .map((one) => one.environmentId),
  ];
}

/**
 * Whether a held computer's row offers Forget, which lets go of that computer alone: any row
 * without its team's Sign out, and the one with it while the phone holds another computer for
 * that team, so one connection can go and the rest stay.
 */
export function kinForgetsAlone<Id extends string>(
  computers: ReadonlyArray<KinExitCandidate<Id>>,
  exits: ReadonlyArray<Id>,
  environmentId: Id,
): boolean {
  return !exits.includes(environmentId) || kinSignOutGroup(computers, environmentId).length > 1;
}

/**
 * Who this phone is signed in as on the Kin a join link points at, from that host's directory;
 * null when the host never said, so the question asks without a name rather than guess one.
 */
export function kinJoinSignedInAs(
  me: ReadonlyArray<{ readonly displayName?: string | undefined }> | null,
): string | null {
  const name = me?.[0]?.displayName?.trim() ?? "";
  return name === "" ? null : name;
}
