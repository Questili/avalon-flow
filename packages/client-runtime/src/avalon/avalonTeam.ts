import {
  AvalonChatError,
  type AvalonInviteId,
  type AvalonOrgId,
  type AvalonOrgsListResult,
  type AvalonPeopleCreateInviteInput,
  type AvalonPeopleCreateInviteResult,
  type AvalonPeopleListInvitesResult,
  type AvalonPeopleListResult,
  type AvalonPeopleRemoveAccessInput,
  type AvalonPeopleRevokeInviteInput,
  type AvalonPeopleSetAccessInput,
  type AvalonPersonAccess,
  type AvalonPersonId,
  type AvalonPersonPlaceSwitches,
  type AvalonPersonPlaces,
  type AvalonPersonProfile,
  type AvalonShell,
  avalonIsLocalOnlyHost,
  avalonOwnerLevel,
  avalonWhenFormat,
} from "@t3tools/contracts";
import { inspectAvalonJoinLink, AVALON_INVITE_SENT_PATH } from "@t3tools/shared/avalonJoinLink";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { mSource, msg, type M } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import type { AvalonAvatarView } from "./avalonScreenState.ts";
import { avalonRoleLine } from "./avalonProfiles.ts";
import type { AvalonWorkChange } from "./avalonWorkStream.ts";
import { avalonFailureText } from "./avalonAnswers.ts";
import { avalonSectionNamed } from "./avalonShell.ts";

export const AVALON_TEAM_TITLE = "Team";
export const AVALON_TEAM_ADD = "Add teammate";
export const AVALON_TEAM_LOAD_FAILED = "Couldn't load your team";
export const AVALON_TEAMMATE_NAME_MAX = 80;

/** What a teammate never sees. Where Avalon is the whole app there is no code to name. */
const avalonTeamPrivacy = (avalonOnly: boolean) =>
  avalonOnly
    ? "They see only what you let them, and none of your settings."
    : "They can't see your code or settings.";

export const AVALON_TEAM_ADD_COPY = {
  linkDropped: (name: string) =>
    `The connection dropped before the link could be shown. Make a new link for ${name} from Team once you're back online.`,
  title: "Add a teammate",
  detail: (avalonOnly: boolean) =>
    `Avalon Flow makes a link for you to send them. Opening it lets them chat with you, your agents and the groups you add them to. ${avalonTeamPrivacy(avalonOnly)}`,
  nameLabel: "Their name",
  nameHint: "This is how they appear in chats.",
  submit: "Make link",
  someoneElse: "Someone else with the same name",
  seesFooter: "Tasks shared with the team, always. You can change these on their page later.",
} as const;

/** Where a new teammate's switches start: client names on, money off, as the host; Files is everyone's. */
export const AVALON_NEW_TEAMMATE_SEES: AvalonPersonPlaceSwitches = {
  clients: true,
  docs: true,
  money: false,
};

const firstName = (name: string) => name.trim().toLowerCase().split(/\s+/)[0] ?? "";

/**
 * A warning, never a refusal, when the typed name shares a first name with someone on the team or
 * with an unopened invite. Removed people are the host's bring-back offer instead.
 */
export function avalonTeammateNameMatch(
  list: Pick<AvalonTeamList, "people" | "invites" | "removed"> | null,
  name: string,
): string | null {
  const typed = firstName(name);
  if (list === null || typed === "") return null;
  const removed = new Set<string>((list.removed ?? []).map((gone) => gone.personId));
  const same = (other: string) => firstName(other) === typed;
  const onTeam = list.people.find(
    (person) => !removed.has(person.personId) && same(person.displayName),
  );
  if (onTeam !== undefined)
    return `Someone called ${onTeam.displayName} is already on the team. Make the link only if this is someone else.`;
  const invited = list.invites.find(
    (invite) => invite.personId === null && same(invite.displayName),
  );
  return invited === undefined
    ? null
    : `${invited.displayName} already has an invite that hasn't been opened. Make the link only if this is someone else.`;
}

export const AVALON_TEAM_ONLY_OWNER = {
  title: "Only an owner can open this",
  detail: "Ask an owner to change someone’s access.",
} as const;

/** The people and unused invite links of an org, as the host last answered. */
export interface AvalonTeamList {
  readonly people: AvalonPeopleListResult["people"];
  readonly joined: AvalonPeopleListResult["joined"];
  readonly invites: AvalonPeopleListInvitesResult["invites"];
  /** Everyone's roles, when read; rows show them under the name. */
  readonly profiles?: ReadonlyArray<AvalonPersonProfile> | undefined;
  /** What each person sees beyond Tasks, from a host that has places. */
  readonly places?: ReadonlyArray<AvalonPersonPlaces> | undefined;
  /** Whose access was removed, from a host that says. */
  readonly removed?: AvalonPeopleListResult["removed"] | undefined;
}

/** What the owner did that the host hasn't confirmed yet, and the last refusal. */
export interface AvalonTeamEdits {
  readonly cancelled: ReadonlySet<AvalonInviteId>;
  /** Access being removed: shown as gone until the host's answer has been read back. */
  readonly removed: ReadonlySet<AvalonPersonId>;
  readonly problem: string | null;
}

export const AVALON_TEAM_NO_EDITS: AvalonTeamEdits = {
  cancelled: new Set(),
  removed: new Set(),
  problem: null,
};

export type AvalonTeammateState = "you" | "owner" | "joined" | "invited" | "no_access";

export interface AvalonTeammate {
  readonly key: string;
  readonly name: string;
  readonly avatar: AvalonAvatarView;
  /** Null until the invite is opened: only then is there a person. */
  readonly personId: AvalonPersonId | null;
  /** The link that hasn't been opened yet, if one is out. */
  readonly inviteId: AvalonInviteId | null;
  readonly state: AvalonTeammateState;
  /** What they may do in Avalon; an invite nobody opened is a member's. */
  readonly access: AvalonPersonAccess;
  /** The row's second line: whether they have joined, and what is still out. */
  readonly detail: string;
  /** Their role tags, as one line; empty when none. */
  readonly roles: string;
  /** "3 open, 1 late": what they hold now; empty when the host doesn't say. */
  readonly load: string;
  /** Their places and the projects they lead; null for the owner-level and invites. */
  readonly places: AvalonPersonPlaces | null;
  /** Their access was removed; a new link lets them back in. */
  readonly removed: boolean;
  /** Removed, the level a new link brings them back at, as owners read it. */
  readonly backAs: AvalonPeopleSetAccessInput["access"] | null;
  /** The Team list's one secondary line: their kind and roles ("Owner · Design"); "" when none. */
  readonly line: string;
  /** Said on the Team list only when they can't be reached as usual; null when all is well. */
  readonly status: AvalonTeammateStatus | null;
}

/** What the Team list says beside someone who isn't simply here: quiet words, never a badge. */
export type AvalonTeammateStatus = "Away" | "Invited" | "No access";

/** "3 open tasks, 1 late", "1 open task" or "Nothing open". */
const avalonLoadLine = (load: { readonly open: number; readonly late: number }) => {
  if (load.open === 0) return "Nothing open";
  const open = load.open === 1 ? "1 open task" : `${load.open} open tasks`;
  return load.late === 0 ? open : `${open}, ${load.late} late`;
};

/**
 * Open-task counts come with the profiles, which avatars keep alive and only people changes move.
 * A screen showing counts calls this with Work's task change number (null while Work isn't live);
 * true means read the profiles again. One per app, so screens stacked on each other read once.
 */
export function avalonOpenCountsFollower(): (
  key: string,
  change: AvalonWorkChange | null,
) => boolean {
  const read = new Map<string, string>();
  return (key, change) => {
    if (change === null) return false;
    const token = typeof change === "number" ? String(change) : `${change.epoch}:${change.seq}`;
    if (read.get(key) === token) return false;
    read.set(key, token);
    return true;
  };
}

/** The places a member's switches turn on, in the order the dock shows them. */
export const AVALON_PLACE_SWITCHES = [
  {
    place: "money",
    label: "Can see Money",
    detail: "Read-only figures of what you share with the team.",
  },
  {
    place: "clients",
    label: "Can see Clients",
    detail: "Client names and contacts. Never terms or what they owe.",
  },
] as const;

/**
 * The owner's things a teammate can be handed beyond Money and Clients (`AVALON_HANDOVERS`), as
 * switches below those two. A shared mailbox is given in chat, where it can be named.
 */
export const AVALON_HANDOVER_SWITCHES = [
  {
    thing: "books",
    label: msg("Keeps the books"),
    detail: msg(
      "Sees Money, and records payments, bills and repayments. Only owners issue invoices or send money.",
    ),
  },
  {
    thing: "people",
    label: msg("Manages people"),
    detail: msg("Invites and removes teammates and their devices. Never makes an owner."),
  },
  {
    thing: "agents",
    label: msg("Manages agents"),
    detail: msg("Creates agents and sets their instructions, check-ins and team rules."),
  },
  {
    thing: "connections",
    label: msg("Manages connections"),
    detail: msg("Connects services and approves their tools."),
  },
  {
    thing: "files",
    label: msg("Manages files"),
    detail: msg("Organises company files, who reads them, and the trash."),
  },
  {
    thing: "company",
    label: msg("Manages company settings"),
    detail: msg(
      "Sets company details, time zone, AI limits, goals and numbers to watch. Can pause and resume the company.",
    ),
  },
] as const;

/** A teammate's page: the list that holds Money, Clients and what else they were handed. */
export const AVALON_HANDOVER_COPY = {
  title: msg("What they can see and do"),
  description: msg(
    "They always see Tasks shared with the team. Each one stays until you switch it off.",
  ),
  mailbox: (name: string) => msg`Sends from ${{ name }}`,
  mailboxDetail: msg("Reads and sends from this shared mailbox."),
} as const;

/** Whether Add teammate asks before it closes: a name typed, or a switch moved from where it starts. */
export const avalonInviteTyped = (draft: {
  readonly name: string;
  readonly sees: AvalonPersonPlaceSwitches;
}): boolean =>
  draft.name.trim() !== "" ||
  AVALON_PLACE_SWITCHES.some(({ place }) => draft.sees[place] !== AVALON_NEW_TEAMMATE_SEES[place]);

/** "Leads Atlas, Billing": the projects someone leads, a label, or nothing; `leads` from an older host. */
const avalonLeadsLine = (places: AvalonPersonPlaces | null, resolve: M) => {
  const led = places === null ? [] : (places.leading ?? places.leads);
  if (led.length === 0) return "";
  const projects = led.map((project) => project.title).join(", ");
  return resolve(msg`Leads ${{ projects }}`);
};

const dayFormat = avalonWhenFormat("date");

/** "18 Nov": the last day an invite link works. */
const formatAvalonInviteDay = (iso: string): string => dayFormat.format(Date.parse(iso));

const ORDER: Record<AvalonTeammateState, number> = {
  you: 0,
  owner: 1,
  joined: 2,
  invited: 3,
  no_access: 4,
};

/** The words for each kind, as the Team screens say them. */
export const AVALON_ACCESS_LABELS: Record<AvalonPersonAccess, string> = {
  owner: msg("Owner"),
  co_owner: msg("Owner"),
  member: msg("Teammate"),
};

/** "Owner · Design", "You", "Leads Atlas": who they are, never whether they joined. */
const avalonTeammateLine = (
  roles: string,
  state: AvalonTeammateState,
  access: AvalonPersonAccess | undefined,
  places: AvalonPersonPlaces | null,
  resolve: M,
) => {
  const kind =
    access !== undefined && state !== "no_access" ? resolve(AVALON_ACCESS_LABELS[access]) : "";
  return [
    state === "you" ? resolve(msg("You")) : "",
    kind,
    roles || avalonLeadsLine(places, resolve),
  ]
    .filter(Boolean)
    .join(" · ");
};

/** Everyone on the team, joined or not, with the owner first. */
export function avalonTeamView(
  list: AvalonTeamList,
  edits: AvalonTeamEdits,
  ownerPersonId: string | null,
  resolve: M = mSource,
): ReadonlyArray<AvalonTeammate> {
  const joined = new Set<string>(list.joined);
  const soleOwner = list.people.filter((p) => avalonOwnerLevel(p.access)).length === 1;
  const invites = list.invites.filter((invite) => !edits.cancelled.has(invite.inviteId));
  const rows: Array<AvalonTeammate> = [];
  const roles = new Map(
    (list.profiles ?? []).map((profile) => [profile.personId, avalonRoleLine(profile.roleTags)]),
  );
  const away = new Set(
    (list.profiles ?? []).flatMap((profile) =>
      profile.awayUntil === undefined ? [] : [profile.personId],
    ),
  );
  const loads = new Map(
    (list.profiles ?? []).flatMap((profile) =>
      profile.load === undefined ? [] : [[profile.personId, avalonLoadLine(profile.load)] as const],
    ),
  );
  for (const person of list.people) {
    const you = person.personId === ownerPersonId;
    const access = person.access ?? "member";
    // Removing access also cancels the person's unused links.
    const removing = edits.removed.has(person.personId);
    const invite = removing ? undefined : invites.find((held) => held.personId === person.personId);
    const state: AvalonTeammateState = you
      ? "you"
      : access === "owner"
        ? "owner"
        : joined.has(person.personId) && !removing
          ? "joined"
          : "no_access";
    const until = invite === undefined ? "" : formatAvalonInviteDay(invite.expiresAt);
    const gone = list.removed?.find((held) => held.personId === person.personId);
    const backAs = gone?.access ?? null;
    const places =
      access === "member"
        ? (list.places?.find((held) => held.personId === person.personId) ?? null)
        : null;
    const namesake = avalonNamesakeHandle(list.people, person);
    const roleLine = roles.get(person.personId) ?? "";
    rows.push({
      key: `person:${person.personId}`,
      name: person.displayName,
      avatar: { kind: "person", seed: `person:${person.personId}`, name: person.displayName },
      personId: person.personId,
      inviteId: you || state === "owner" ? null : (invite?.inviteId ?? null),
      state,
      access,
      roles: roleLine,
      load: loads.get(person.personId) ?? "",
      places,
      removed: gone !== undefined,
      backAs,
      line: [
        namesake ?? "",
        avalonTeammateLine(roleLine, state, person.access, places, resolve),
        you && soleOwner && avalonOwnerLevel(access)
          ? resolve(msg("You’re the last owner. Choose a teammate to make them an owner too."))
          : "",
      ]
        .filter((part) => part !== "")
        .join(" · "),
      status:
        state === "no_access"
          ? invite === undefined
            ? "No access"
            : "Invited"
          : away.has(person.personId)
            ? "Away"
            : null,
      detail: `${namesake === null ? "" : `${namesake} · `}${
        state === "you"
          ? "You"
          : state === "owner"
            ? resolve(AVALON_ACCESS_LABELS.owner)
            : state === "joined"
              ? `${access === "co_owner" ? resolve(AVALON_ACCESS_LABELS.co_owner) : avalonLeadsLine(places, resolve) || "Joined"}${
                  invite === undefined
                    ? ""
                    : `. A link for another device hasn't been opened; it works until ${until}.`
                }`
              : invite === undefined
                ? "No access. Make a new link to let them back in."
                : `Hasn't opened the new link. It works until ${until}.`
      }`,
    });
  }
  for (const invite of invites) {
    if (invite.personId !== null) continue;
    rows.push({
      key: `invite:${invite.inviteId}`,
      name: invite.displayName,
      avatar: { kind: "person", seed: `invite:${invite.inviteId}`, name: invite.displayName },
      personId: null,
      inviteId: invite.inviteId,
      state: "invited",
      access: "member",
      roles: "",
      load: "",
      places: null,
      removed: false,
      backAs: null,
      line: "",
      status: "Invited",
      detail: `Hasn't joined yet. The link works until ${formatAvalonInviteDay(invite.expiresAt)}.`,
    });
  }
  return rows.sort(
    (a, b) =>
      ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name) || (a.key < b.key ? -1 : 1),
  );
}

/** People with an open link to get back in; a first invite has no person yet. */
export const avalonInvitedPeople = (
  invites: AvalonTeamList["invites"] | null,
): ReadonlyArray<AvalonPersonId> =>
  (invites ?? []).flatMap((invite) => (invite.personId === null ? [] : [invite.personId]));

/**
 * Who a people picker shows: teammates who hold Avalon now, then re-invited ones who haven't opened
 * the new link, shown as invited and not pickable. Teammates whose access was removed, and anyone
 * an owner keeps the viewer from messaging (`apart`), are left out.
 */
export function avalonPickablePeople<P extends { readonly personId: AvalonPersonId }>(
  people: ReadonlyArray<P>,
  joined: ReadonlyArray<AvalonPersonId>,
  invited: ReadonlyArray<AvalonPersonId>,
  apart: ReadonlyArray<AvalonPersonId> = [],
): ReadonlyArray<{ readonly person: P; readonly invited: boolean }> {
  const holds = new Set(joined);
  const asked = new Set(invited);
  const open = people.filter((p) => !apart.includes(p.personId));
  return [
    ...open.filter((p) => holds.has(p.personId)).map((person) => ({ person, invited: false })),
    ...open
      .filter((p) => !holds.has(p.personId) && asked.has(p.personId))
      .map((person) => ({ person, invited: true })),
  ];
}

/**
 * The removed person a new teammate's name matches, as the host matches it (name, or the handle
 * the name makes): who "Bring back" makes a new link for, instead of a second person.
 */
export function avalonRemovedNamesake(
  list: Pick<AvalonTeamList, "people" | "joined"> | null,
  name: string,
): AvalonPeopleListResult["people"][number] | null {
  const wanted = name.trim().toLowerCase();
  const handle = wanted.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const joined = new Set<string>(list?.joined ?? []);
  return (
    list?.people.find(
      (person) =>
        !joined.has(person.personId) &&
        person.access !== "owner" &&
        (person.displayName.trim().toLowerCase() === wanted || person.handle === handle),
    ) ?? null
  );
}

/** "@meera-2" when someone else in `people` has this person's name, so the two read apart. */
export function avalonNamesakeHandle(
  people: ReadonlyArray<{
    readonly personId: string;
    readonly displayName: string;
    readonly handle: string;
  }>,
  person: { readonly personId: string; readonly displayName: string; readonly handle: string },
): string | null {
  const name = person.displayName.trim().toLowerCase();
  return people.some(
    (other) =>
      other.personId !== person.personId && other.displayName.trim().toLowerCase() === name,
  )
    ? `@${person.handle}`
    : null;
}

/** A picker row's second line: the handle of a namesake, then the reason it is not pickable. */
export const avalonPickLine = (namesake: string | null, unpickable: string | null): string | null =>
  [namesake, unpickable].filter((part) => part !== null).join(" · ") || null;

/** The second line of the way in from the chat list. */
export function avalonTeamEntrySummary(
  list: AvalonTeamList | null,
  ownerPersonId: string | null,
): string {
  if (list === null) return "The people who chat with you and your agents";
  const rows = avalonTeamView(list, AVALON_TEAM_NO_EDITS, ownerPersonId);
  const joined = rows.filter((row) => row.state === "joined" || row.state === "owner").length;
  const waiting = rows.filter((row) => row.state === "invited").length;
  if (joined === 0 && waiting === 0) return "Add the people you work with";
  const parts = [
    ...(joined === 0 ? [] : [joined === 1 ? "1 teammate" : `${joined} teammates`]),
    ...(waiting === 0
      ? []
      : [waiting === 1 ? "1 hasn't joined yet" : `${waiting} haven't joined yet`]),
  ];
  return parts.join(", ");
}

/** A teammate's name as the host will store it, or what to fix. */
export function avalonTeammateNameCheck(
  value: string,
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly problem: string } {
  const name = value.trim();
  if (name === "") return { ok: false, problem: "Type their name." };
  if (name.length > AVALON_TEAMMATE_NAME_MAX)
    return { ok: false, problem: `Keep the name under ${AVALON_TEAMMATE_NAME_MAX} characters.` };
  return { ok: true, name };
}

/**
 * The link the owner sends: the invite page on the address this device reaches Avalon at. A browser
 * opens it; the phone app takes it pasted, scanned, or handed over by that page.
 */
export function avalonInviteLink(httpBaseUrl: string, secret: string): string {
  const url = new URL(AVALON_INVITE_SENT_PATH, httpBaseUrl);
  url.hash = secret;
  return url.toString();
}

export const AVALON_INVITE_LOCAL_ONLY_NOTE =
  "This link uses an address that only works on this device, so it won't open on anyone else's. Open Avalon Flow at the address your team can reach, then make the link there.";

export const AVALON_INVITE_PUBLIC_HTTP_NOTE = msg(
  "This link will be refused because it starts with http://. Open Avalon Flow at an https:// address, then make the link there.",
);

/** Prefer the host's public address, and warn when the resulting link won't open. */
export function avalonShareLink(
  address: { readonly publicUrl: string | undefined; readonly httpBaseUrl: string },
  secret: string,
): { readonly link: string; readonly note: string | null; readonly scannable: boolean } {
  const link = avalonInviteLink(address.publicUrl ?? address.httpBaseUrl, secret);
  const note =
    inspectAvalonJoinLink(link, { exact: true })._tag === "Insecure"
      ? AVALON_INVITE_PUBLIC_HTTP_NOTE
      : avalonIsLocalOnlyHost(new URL(link).hostname)
        ? AVALON_INVITE_LOCAL_ONLY_NOTE
        : null;
  return {
    link,
    note,
    scannable: note === null,
  };
}

export const AVALON_INVITE_PHONE_NOTE =
  'It opens in a browser, or in the phone app: on its first screen they tap "Join with link or QR".';

/** QR code, live join status, and expiry copy shared by web and mobile invite screens. */
export const AVALON_INVITE_QR_COPY = {
  scan: msg("Scan this code with their phone, or send them the link below."),
  waiting: msg("Waiting for them to join…"),
  qrTitle: (name: string, resolve: M = mSource) => resolve(msg`Join code for ${{ name }}`),
  joinedTitle: (name: string, resolve: M = mSource) => resolve(msg`${{ name }} has joined`),
  joinedDetail: (name: string, resolve: M = mSource) =>
    resolve(
      msg`${{ name }} is now signed in to Avalon Flow. This invite link can't be used again.`,
    ),
  expiredTitle: msg("This invite link no longer works"),
  expiredDetail: msg("It has expired or was cancelled. Make a new link from Team to invite them."),
  usedDetail: msg("It was used or cancelled. Make a new link from Team if they still need one."),
} as const;

/** Workspace and inviter names for contextual invite sharing, from the host probe and team list. */
export function avalonTeamShareContext(
  orgs: AvalonOrgsListResult | null,
  orgId: AvalonOrgId,
  list: Pick<AvalonTeamList, "people"> | null,
  viewerPersonId: string | null,
): { readonly workspaceName: string | null; readonly inviterName: string | null } {
  const org = orgs?.orgs.find((candidate) => candidate.orgId === orgId) ?? orgs?.orgs[0];
  const me = orgs?.me.find((entry) => entry.orgId === org?.orgId) ?? orgs?.me[0];
  const viewer =
    viewerPersonId === null
      ? undefined
      : list?.people.find((person) => person.personId === viewerPersonId);
  return {
    workspaceName: org?.name ?? null,
    inviterName: me?.displayName ?? viewer?.displayName ?? null,
  };
}

/**
 * Contextual share payload for native web (`{ title, text, url }`) and mobile (`{ title, message }`)
 * share sheets. Contains exactly one URL so `inspectAvalonJoinLink` parses pasted messages cleanly.
 */
export function avalonInviteSharePayload(
  input: {
    readonly link: string;
    readonly displayName: string;
    readonly workspaceName?: string | null | undefined;
    readonly inviterName?: string | null | undefined;
  },
  resolve: M = mSource,
): {
  readonly title: string;
  readonly text: string;
  readonly url: string;
  readonly message: string;
} {
  const name = input.displayName.trim();
  const workspace = input.workspaceName?.trim() || null;
  const inviter = input.inviterName?.trim() || null;
  const title =
    workspace !== null
      ? resolve(msg`Join ${{ workspace }} on Avalon Flow`)
      : resolve(msg("Join Avalon Flow"));
  const text =
    inviter !== null && workspace !== null
      ? resolve(
          msg`${{ inviter }} invited you to join ${{ workspace }} as ${{ name }}. This invite link works once.`,
        )
      : workspace !== null
        ? resolve(
            msg`You're invited to join ${{ workspace }} as ${{ name }}. This invite link works once.`,
          )
        : inviter !== null
          ? resolve(
              msg`${{ inviter }} invited you to join Avalon Flow as ${{ name }}. This invite link works once.`,
            )
          : resolve(
              msg`You're invited to join Avalon Flow as ${{ name }}. This invite link works once.`,
            );
  return {
    title,
    text,
    url: input.link,
    message: `${text}\n\n${input.link}`,
  };
}

export type AvalonInviteLiveState = "waiting" | "joined" | "used" | "expired";

/**
 * Whether the person a link is for is signed in already, read when the link is made. With no list
 * read yet, an existing person counts as signed in, so the view never claims a join it can't see.
 */
export function avalonInviteTargetJoined(
  invite: { readonly personId: AvalonPersonId | null },
  list: Pick<AvalonTeamList, "joined"> | null,
): boolean {
  if (invite.personId === null) return false;
  return list === null || list.joined.includes(invite.personId);
}

/**
 * Live status of an open invite view. "joined" needs the person to go from not signed in to
 * signed in. A link for another device of someone already signed in has no such signal: gone from
 * the list, it was used or another owner cancelled it, so it reads "used", never "joined".
 */
export function avalonInviteLiveState(input: {
  readonly invite: Pick<AvalonMadeInvite, "inviteId" | "handle" | "expiresAt"> & {
    readonly personId?: AvalonPersonId | null;
  };
  readonly list: Pick<AvalonTeamList, "people" | "joined" | "invites"> | null;
  readonly edits: Pick<AvalonTeamEdits, "cancelled" | "removed">;
  readonly seen: boolean;
  /** `avalonInviteTargetJoined` when the link was made. */
  readonly targetWasJoined: boolean;
  readonly nowMs: number;
}): AvalonInviteLiveState {
  const { invite, list, edits, seen, targetWasJoined, nowMs } = input;
  if (edits.cancelled.has(invite.inviteId)) return "expired";
  if (Date.parse(invite.expiresAt) <= nowMs) return "expired";
  if (list === null || list.invites.some((held) => held.inviteId === invite.inviteId))
    return "waiting";
  if (targetWasJoined) return seen ? "used" : "waiting";

  const targetPersonId = invite.personId ?? null;
  const matchedPerson =
    targetPersonId !== null
      ? list.people.find((person) => person.personId === targetPersonId)
      : list.people.find((person) => person.handle === invite.handle);
  const personJoined =
    matchedPerson !== undefined &&
    list.joined.includes(matchedPerson.personId) &&
    !edits.removed.has(matchedPerson.personId);
  // A fast join can land before the first refresh ever showed the invite.
  if (personJoined) return "joined";
  return seen ? "expired" : "waiting";
}

/** What the owner reads beside a link, once: who it lets in, that it works once, and until when. */
export function avalonInviteLinkCopy(invite: {
  readonly displayName: string;
  readonly expiresAt: string;
  readonly replaced: boolean;
}): { readonly title: string; readonly detail: string } {
  const name = invite.displayName;
  return {
    title: `Send this link to ${name}`,
    detail: `Anyone with this link can join as ${name} until it is used. It works once, until ${formatAvalonInviteDay(invite.expiresAt)}. Avalon Flow doesn't send it for you and won't show it again; if it gets lost, make a new one here.${invite.replaced ? " The earlier link no longer works." : ""}`,
  };
}

/** The confirmation before a teammate is signed out everywhere. */
export function avalonRemoveAccessCopy(name: string): {
  readonly title: string;
  readonly detail: string;
  readonly confirm: string;
} {
  return {
    title: `Remove ${name}'s access?`,
    detail: `${name} is signed out on every device and any unused link stops working. Their open tasks stay in their name and show under Needs attention, for you to give to someone else; nothing moves on its own. A new link brings them back with the same role, projects, tasks and chats.`,
    confirm: "Remove access",
  };
}

/** The button that takes back an unopened link, and the confirmation before it does. */
function avalonCancelInviteCopy(teammate: AvalonTeammate) {
  const label = teammate.state === "invited" ? "Cancel invite" : "Cancel unopened link";
  return {
    label,
    title: `${label}?`,
    detail: `The link you gave ${teammate.name} stops working. You can make a new one later.`,
    keep: "Keep it",
  };
}

/** The host's own sign-in uses pairing, never an invite or a teammate removal. */
export function avalonTeammateActions(
  teammate: AvalonTeammate,
  viewer: AvalonPersonAccess = "owner",
  managesPeople = false,
): {
  /** The button that makes a link, and what it says underneath. */
  readonly link: { readonly label: string; readonly hint: string } | null;
  readonly cancel: ReturnType<typeof avalonCancelInviteCopy> | null;
  readonly remove: boolean;
} {
  const isOwner = avalonOwnerLevel(viewer);
  if (teammate.state === "you" || teammate.state === "owner" || (!isOwner && !managesPeople))
    return { link: null, cancel: null, remove: false };
  if (
    !isOwner &&
    (avalonOwnerLevel(teammate.access) || avalonOwnerLevel(teammate.backAs ?? undefined))
  )
    return { link: null, cancel: null, remove: false };
  const replaces = teammate.inviteId !== null;
  return {
    link:
      teammate.state === "joined"
        ? {
            label: "Link for another device",
            hint: replaces
              ? "Makes a fresh link and stops the unopened one working."
              : "For a new phone or browser. The devices they already use stay signed in.",
          }
        : {
            label: "Make a new link",
            hint: replaces
              ? "Use this if the link was lost. The earlier link stops working."
              : "Lets them back in as the same person, with their chats.",
          },
    cancel: replaces ? avalonCancelInviteCopy(teammate) : null,
    // Already removed, an unopened link is ended by cancelling it.
    remove:
      teammate.personId !== null && !teammate.removed && (teammate.state === "joined" || replaces),
  };
}

/** The kinds the owner may give someone who has joined, and what each lets them do. */
export const AVALON_ACCESS_CHOICES = [
  {
    access: "co_owner",
    label: AVALON_ACCESS_LABELS.co_owner,
    detail: msg("Runs the company with you: Tasks, Money, Clients, Files, agents and Settings."),
  },
  {
    access: "member",
    label: AVALON_ACCESS_LABELS.member,
    detail: msg(
      "Chats with anyone in the company unless you restrict it, and Tasks shared with them.",
    ),
  },
] as const satisfies ReadonlyArray<{
  readonly access: AvalonPeopleSetAccessInput["access"];
  readonly label: string;
  readonly detail: string;
}>;

/** The kind the owner's picker shows as chosen: for someone removed, the one they come back at. */
export const avalonTeammateKind = (teammate: AvalonTeammate): AvalonPersonAccess =>
  teammate.backAs ?? teammate.access;

/** What the owner is asked before changing someone's kind; `back` for someone removed. */
export function avalonAccessChangeCopy(
  name: string,
  access: AvalonPeopleSetAccessInput["access"],
  back = false,
  shell?: AvalonShell | null,
): { readonly title: string; readonly detail: string; readonly confirm: string } {
  if (back)
    return access === "co_owner"
      ? {
          title: `Make ${name} an owner?`,
          detail: `A new link brings ${name} back as an owner.`,
          confirm: "Make owner",
        }
      : {
          title: `Make ${name} a teammate?`,
          detail: `A new link brings ${name} back as a teammate.`,
          confirm: "Make teammate",
        };
  return access === "co_owner"
    ? {
        title: `Make ${name} an owner?`,
        detail: `${name} ${avalonSectionNamed(shell, "will see Tasks, Money, Clients, Files and Settings, use every agent in their own chats with it, and confirm what you can. They can also add and remove owners.")}`,
        confirm: "Make owner",
      }
    : {
        title: `Make ${name} a teammate?`,
        detail: `${name} goes back to chats and the tasks shared with them. Agent work they started stops now.`,
        confirm: "Make teammate",
      };
}

/** Whether the viewer may change this teammate's kind: owners, except on their own and the host’s rows. */
export const avalonTeammateKindEditable = (teammate: AvalonTeammate, viewer: AvalonPersonAccess) =>
  avalonOwnerLevel(viewer) &&
  teammate.personId !== null &&
  teammate.state !== "you" &&
  teammate.access !== "owner";

/** The owner and co-owners message every agent in their own chats: no per-agent switch applies. */
export const avalonTeammateAgentsLine = (teammate: AvalonTeammate): string | null =>
  avalonOwnerLevel(teammate.access)
    ? `${teammate.name} can message every agent, each in their own chat.`
    : null;

export type AvalonTeammateFold = "tasks" | "projects" | "reach" | "profile" | "devices";

/** The folded parts of a teammate's page, as headings. */
export const AVALON_TEAMMATE_FOLDS: Record<AvalonTeammateFold, string> = {
  tasks: "Tasks",
  projects: "Projects",
  reach: "Who can message",
  profile: "Profile",
  devices: "Devices",
};

/** "2 projects", "1 device": a fold's count; null while it isn't read. */
export const avalonFoldCount = (count: number | null, one: string, many: string): string | null =>
  count === null ? null : count === 1 ? `1 ${one}` : `${count} ${many}`;

/**
 * A teammate's page, top to bottom: what they can see and do under their name, then the rest
 * folded, the link while they haven't joined, and removing access last. Once they have joined, a
 * link for another device sits with their devices.
 */
export function avalonTeammatePage(
  teammate: AvalonTeammate,
  viewer: AvalonPersonAccess,
  managesPeople = false,
) {
  const offered = avalonTeammateActions(teammate, viewer, managesPeople);
  const devices = offered.remove && teammate.state === "joined";
  const folds: ReadonlyArray<AvalonTeammateFold> =
    teammate.personId === null
      ? []
      : [
          "tasks",
          ...(teammate.places === null ? [] : (["projects"] as const)),
          "reach",
          "profile",
          ...(devices ? (["devices"] as const) : []),
        ];
  return {
    canSee: teammate.personId !== null && teammate.places !== null,
    canDo: avalonTeammateKindEditable(teammate, viewer),
    folds,
    link: offered.link === null ? null : devices ? ("devices" as const) : ("open" as const),
    remove: offered.remove,
  };
}

const isChatError = Schema.is(AvalonChatError);

/** Why a team change didn't happen, in the owner's words. `doing` reads "make this link". */
function avalonTeamProblem(error: unknown, doing: string): string {
  if (isChatError(error) && error.reason === "disabled")
    return "Avalon Flow is turned off on this server.";
  return avalonFailureText(error, `Couldn't ${doing}.`, {
    refused: `Only an owner can ${doing}.`,
    gone: "That person or link is no longer here.",
    device: `This device isn't allowed to ${doing}.`,
  });
}

const isGone = (error: unknown) => isChatError(error) && error.reason === "not_found";

type Sent<A> = Promise<AtomCommandResult<A, unknown>>;

/** A link fresh from the host. The secret lives only in the screen that shows it. */
export interface AvalonMadeInvite extends AvalonPeopleCreateInviteResult {
  /** The existing teammate this link is for, or null for a brand-new teammate. */
  readonly personId: AvalonPersonId | null;
  /** An earlier unopened link was stopped to make this one. */
  readonly replaced: boolean;
}

/**
 * The owner's team changes. Cancelling and removing show at once and come back if the host
 * refuses; a link is only shown once the host has made it.
 */
export function createAvalonTeamActions(options: {
  readonly orgId: AvalonOrgId;
  readonly createInvite: (
    input: AvalonPeopleCreateInviteInput,
  ) => Sent<AvalonPeopleCreateInviteResult>;
  readonly revokeInvite: (input: AvalonPeopleRevokeInviteInput) => Sent<unknown>;
  readonly removeAccess: (input: AvalonPeopleRemoveAccessInput) => Sent<unknown>;
  readonly setAccess: (input: AvalonPeopleSetAccessInput) => Sent<unknown>;
  readonly update: (change: (edits: AvalonTeamEdits) => AvalonTeamEdits) => void;
  /** Reads the people and links again; settles when both are in, or couldn't be read. */
  readonly refresh: () => Promise<void>;
}) {
  const { orgId, update } = options;
  const without = <A>(set: ReadonlySet<A>, value: A) => {
    const next = new Set(set);
    next.delete(value);
    return next;
  };
  const cancelInvite = async (inviteId: AvalonInviteId): Promise<boolean> => {
    update((edits) => ({
      ...edits,
      problem: null,
      cancelled: new Set(edits.cancelled).add(inviteId),
    }));
    const result = await options.revokeInvite({ orgId, inviteId });
    const failure = AsyncResult.isSuccess(result) ? null : squashAtomCommandFailure(result);
    // Already opened or run out: the list says which once it is read again.
    const done = failure === null || isGone(failure);
    if (!done)
      update((edits) => ({
        ...edits,
        cancelled: without(edits.cancelled, inviteId),
        problem: avalonTeamProblem(failure, "cancel this invite"),
      }));
    void options.refresh();
    return done;
  };
  return {
    cancelInvite,
    /**
     * A link for a new teammate, or for a person who needs another. `replaces` is their unopened
     * link, stopped first so two never work at once.
     */
    makeLink: async (input: {
      readonly displayName: string;
      readonly personId: AvalonPersonId | null;
      readonly replaces: AvalonInviteId | null;
      /** Someone else who shares a removed person's name, not them. */
      readonly newPerson?: true;
      /** What a new teammate will see once they join. */
      readonly sees?: AvalonPersonPlaceSwitches;
    }): Promise<
      | { readonly ok: true; readonly invite: AvalonMadeInvite }
      | { readonly ok: false; readonly problem: string; readonly bringBack?: true }
    > => {
      if (input.replaces !== null && !(await cancelInvite(input.replaces)))
        return { ok: false, problem: avalonTeamProblem(null, "make this link") };
      const result = await options.createInvite({
        orgId,
        displayName: input.displayName,
        ...(input.personId === null ? {} : { personId: input.personId }),
        ...(input.newPerson === true ? { newPerson: true } : {}),
        ...(input.sees === undefined ? {} : { sees: input.sees }),
      });
      void options.refresh();
      if (AsyncResult.isSuccess(result)) {
        if (input.replaces !== null) {
          const replaced = input.replaces;
          update((edits) => ({ ...edits, cancelled: without(edits.cancelled, replaced) }));
        }
        return {
          ok: true,
          invite: { ...result.value, personId: input.personId, replaced: input.replaces !== null },
        };
      }
      const failure = squashAtomCommandFailure(result);
      // The host found a removed person by this name: its words offer to bring them back.
      if (input.personId === null && isChatError(failure) && failure.reason === "conflict")
        return { ok: false, problem: failure.message, bringBack: true };
      const problem = avalonTeamProblem(failure, "make this link");
      return {
        ok: false,
        problem: input.replaces === null ? problem : `${problem} The earlier link was stopped.`,
      };
    },
    removeAccess: async (personId: AvalonPersonId): Promise<boolean> => {
      update((edits) => ({
        ...edits,
        problem: null,
        removed: new Set(edits.removed).add(personId),
      }));
      const result = await options.removeAccess({ orgId, personId });
      const ok = AsyncResult.isSuccess(result);
      // The row stays as removed until the list that says so is in, so it never flickers back.
      if (ok) await options.refresh();
      update((edits) => ({
        ...edits,
        removed: without(edits.removed, personId),
        problem: ok
          ? edits.problem
          : avalonTeamProblem(squashAtomCommandFailure(result), "remove their access"),
      }));
      if (!ok) void options.refresh();
      return ok;
    },
    /** Makes them an owner or a teammate. Shown once the host has read it back. */
    setAccess: async (
      personId: AvalonPersonId,
      access: AvalonPeopleSetAccessInput["access"],
    ): Promise<boolean> => {
      update((edits) => ({ ...edits, problem: null }));
      const result = await options.setAccess({ orgId, personId, access });
      const ok = AsyncResult.isSuccess(result);
      await options.refresh();
      if (!ok)
        update((edits) => ({
          ...edits,
          problem: avalonTeamProblem(squashAtomCommandFailure(result), "change what they can do"),
        }));
      return ok;
    },
    dismissProblem: () => update((edits) => ({ ...edits, problem: null })),
  };
}

export type AvalonTeamActions = ReturnType<typeof createAvalonTeamActions>;

/** A teammate's page. */
export const AVALON_TEAM_COPY = {
  loading: "Loading your team",
  saveFailed: "That didn't save.",
  inviteLinkFor: (name: string) => `Invite link for ${name}`,
  canDo: "What they can do",
  canDoBack: "What they can do when they're back",
  canSee: "What they can see",
  sharedAlways: "Tasks shared with the team, always.",
  /** Web's section line: the same, as a sentence. */
  sharedAlwaysLine: "They always see Tasks shared with the team.",
  profileRow: "Their skills, how to talk to them, and their hours",
} as const;

/** Past this many people Team has a search; fewer read at a glance. */
export const AVALON_TEAM_SEARCH_FROM = 20;

/** Team's list once it is long: its search, its count and its honest end, web and phone. */
export const AVALON_TEAM_LIST = {
  heading: (count: number) => `People · ${count}`,
  search: "Search people",
  everyone: (count: number) =>
    count === 1 ? "1 person. That's everyone." : `${count} people. That's everyone.`,
  matching: (shown: number, count: number) => `${shown} of ${count} people match`,
  noMatch: "No one on the team matches.",
} as const;

/** The people a Team search shows: every typed word in their name, roles or line, in any case. */
export function avalonTeamSearch<
  R extends Pick<AvalonTeammate, "name" | "roles" | "line" | "detail">,
>(rows: ReadonlyArray<R>, query: string): ReadonlyArray<R> {
  const words = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = `${row.name} ${row.roles} ${row.line} ${row.detail}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Settings → Team, the page and its list, in the owner's words. */
export const AVALON_TEAM_PAGE = {
  purpose: "The people in your company, and the agents everyone can use.",
  talkTo: "Agents everyone can use",
  people: "People",
  teamAgentDetail: "The agent everyone on your team can chat with",
  teamAgentRestricted: "Everyone can chat with it, except people you've restricted",
  companyChatDetail: "One chat for the whole team; the team agent answers when nobody is named",
  suggested: (name: string) => `${name} (suggested)`,
  /** The People section's line while nobody is restricted from messaging anyone. */
  reachNone: "Everyone can message everyone. To limit who someone can message, open their row.",
  loadFailed: "Couldn't load your team.",
  open: (name: string) => `Open ${name}`,
} as const;

/** A teammate's own page inside Settings → Team. */
export const AVALON_TEAMMATE_PAGE = {
  profile: "Profile",
  openProfile: (name: string) => `Open ${name}'s profile`,
  access: "Access",
  link: "Invite link",
  unopened: "Unopened link",
  cancelDetail: "The link you gave them stops working.",
  removeTitle: "Remove access",
  removeDetail: "Signs them out everywhere. A new link brings them back.",
  remove: "Remove",
} as const;

/** Team, read as groups: the people on it, then the invites nobody has opened yet, folded. */
export const AVALON_TEAM_GROUPS = {
  invited: "Invited, not joined yet",
  hideInvites: "Hide invites",
  /** A new company's Team, with only its owner: one thing to do. */
  aloneTitle: "Add the people you work with",
  aloneDetail:
    "You're the only one here so far. Each person gets a link to join and sees only what you let them.",
  /** Add teammate asks the name; what they see starts at the usual and sits behind More. */
  more: "More",
  less: "Less",
  seesDefault: (sees: AvalonPersonPlaceSwitches) => {
    const places = AVALON_PLACE_SWITCHES.filter((entry) => sees[entry.place]).map((entry) =>
      entry.label.replace("Can see ", ""),
    );
    const last = places[places.length - 1];
    return last === undefined
      ? "Teammate · sees shared tasks only"
      : `Teammate · can also see ${places.length === 1 ? last : `${places.slice(0, -1).join(", ")} and ${last}`}`;
  },
} as const;

/** The people on the team, and apart from them the invites nobody has opened yet. */
export function avalonTeamGroups(rows: ReadonlyArray<AvalonTeammate>): {
  readonly people: ReadonlyArray<AvalonTeammate>;
  readonly invited: ReadonlyArray<AvalonTeammate>;
} {
  return {
    people: rows.filter((row) => row.state !== "invited"),
    invited: rows.filter((row) => row.state === "invited"),
  };
}
