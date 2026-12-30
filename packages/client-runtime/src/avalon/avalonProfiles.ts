import { AVALON_ROLE_TAGS_MAX, type AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import {
  AVALON_OWNER_NAME_UNSET,
  AVALON_PROFILE_NAME_MAX,
  AVALON_PROFILE_SKILLS_MAX,
  AVALON_PROFILE_TALK_MAX,
  AvalonGithubLogin,
  type AvalonPeopleProfilesResult,
  type AvalonPersonProfile,
  type AvalonPersonQuietHours,
  type AvalonWorkHours,
} from "@t3tools/contracts/avalonPeople";

import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { avalonFailure } from "./avalonAnswers.ts";
import type { AvalonDraftGroup } from "./avalonWorkForms.ts";
import {
  avalonClockSpan,
  avalonZoneLabel,
  avalonZoneName,
  avalonZoneSearchText,
} from "./avalonTimeZone.ts";

export { AVALON_PROFILE_NAME_MAX, AVALON_PROFILE_SKILLS_MAX, AVALON_PROFILE_TALK_MAX };

export const AVALON_PROFILE_COPY = {
  runsWorkspace: "Owner",
  skillsExample: "For example: SwiftUI, App Store releases",
  title: "Profile",
  mine: "Your profile",
  edit: "Edit profile",
  editOf: (what: string) => `Edit ${what.toLowerCase()}`,
  saveProfile: "Save profile",
  pictureLabel: "Picture",
  save: "Save",
  saveUsername: "Save username",
  saving: "Saving…",
  failed: "Couldn't save.",
  loadFailed: "Couldn't load this profile.",
  nameLabel: "Name",
  tagsLabel: "Roles",
  tagsHint: "Short words such as tech, design or sales. Separate them with commas.",
  skillsLabel: "Skills",
  skillsHint: "Everyone on the team and their agents can read this.",
  talkLabel: "How to talk to me",
  talkHint: "Agents read this before they write to you. Only you can change it.",
  noTalk: "Not said yet",
  hoursLabel: "Working hours",
  /** The hours' own row under Working hours, beside Time zone. */
  hoursRow: "Hours",
  timeZoneLabel: "Time zone",
  quietLabel: "Quiet hours",
  quietHint: msg("Alerts stay silent. Messages still arrive in chat right away."),
  noHours: "Not set",
  noSkills: "Nothing yet",
  noTags: "No roles yet",
  /** Web's profile rows: one word for every empty value. */
  rowEmpty: "Not set",
  pictureAdd: "Add picture",
  pictureChange: "Change picture",
  pictureRemove: "Remove picture",
  pictureFailed: "The picture didn't upload. Try a smaller image.",
  pictureSaved: "Picture saved.",
  pictureRemoved: "Picture removed.",
  aboutYou: "About you",
  moreAboutYou: "More about you",
  moreAboutThem: "More about them",
} as const;

export const AVALON_GITHUB_LOGIN = {
  label: "GitHub username",
  who: "Only for people whose code is on GitHub.",
  none: "Not set",
  unconfirmed: (person: string) => `Set by ${person}, not confirmed`,
  waiting: "Waiting for an owner to confirm it",
  confirmedBy: "An owner confirms it in Team before Avalon Flow uses it for private repos.",
  toConfirm: "Confirm GitHub",
  confirm: "Confirm",
  confirmFailed: "Couldn't confirm the GitHub username.",
  mineHint: "Avalon Flow uses it to find your pull requests when you ask an agent to review them.",
  theirHint:
    "Avalon Flow uses it to find their pull requests when they ask an agent to review them.",
  set: "Add GitHub username…",
  change: "Change",
  remove: "Remove",
  removeTitle: "Remove the GitHub username?",
  removeDetail: (mine: boolean) =>
    mine
      ? "Avalon Flow stops finding your pull requests until you add it again."
      : "Avalon Flow stops finding their pull requests until it's added again.",
  save: "Save",
  saveUsername: "Save username",
  saving: "Saving…",
  invalid:
    "That isn't a GitHub username. It is 1 to 39 letters, digits and single hyphens, and doesn't start or end with a hyphen.",
  failed: "Couldn't save the GitHub username.",
} as const;

const isGithubLogin = Schema.is(AvalonGithubLogin);

/** What was typed, as the host takes it: a username, or null to clear it. A leading @ is dropped. */
export function avalonGithubLoginInput(
  text: string,
):
  | { readonly ok: true; readonly login: string | null }
  | { readonly ok: false; readonly problem: string } {
  const typed = text.trim();
  if (typed === "") return { ok: true, login: null };
  const login = typed.replace(/^@/, "");
  return isGithubLogin(login)
    ? { ok: true, login }
    : { ok: false, problem: AVALON_GITHUB_LOGIN.invalid };
}

export const avalonGithubLoginFailure = (cause: unknown) =>
  avalonFailure(cause, AVALON_GITHUB_LOGIN.failed).text;

export const AVALON_TEAM_AGENT_COPY = {
  label: "Team agent",
  off: "Off",
  detail: "Everyone on your team can chat with this agent. It sees only what each person may see.",
  detailRestricted:
    "Everyone on your team can chat with this agent, except the people restricted from it under Who can message. It sees only what each person may see.",
  suggested: "Suggested",
  failed: "Couldn't change the team agent.",
} as const;

export const AVALON_DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const MAX_TAG_LENGTH = 24;

/** "Tech, iOS / sales" → ["tech", "ios", "sales"]: lowercase slugs, deduplicated, at most six. */
export function avalonParseRoleTags(text: string): ReadonlyArray<string> {
  const tags: Array<string> = [];
  for (const raw of text.split(/[,/\n]+/)) {
    const tag = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_TAG_LENGTH)
      .replace(/-+$/, "");
    if (tag !== "" && !tags.includes(tag)) tags.push(tag);
  }
  return tags.slice(0, AVALON_ROLE_TAGS_MAX);
}

/** "Mon–Fri 10:00 AM – 7:00 PM", or the days listed when they don't run on. */
export function avalonHoursLine(hours: AvalonWorkHours | null, locale?: string): string | null {
  if (hours === null || hours.days.length === 0) return null;
  const days = [...new Set(hours.days)].sort((a, b) => a - b);
  const run =
    days.length > 2 &&
    days.every((day, index) => index === 0 || day === (days[index - 1] ?? 0) + 1);
  const named = run
    ? `${AVALON_DAY_LABELS[days[0] ?? 0]}–${AVALON_DAY_LABELS[days.at(-1) ?? 0]}`
    : days.map((day) => AVALON_DAY_LABELS[day]).join(", ");
  return `${named} ${avalonClockSpan(hours.start, hours.end, locale)}`;
}

/** A Team row's or chat profile's second line: their roles, or nothing. */
export function avalonRoleLine(tags: ReadonlyArray<string>): string {
  // Tags are stored as typed; an all-lowercase one reads as a label ("Design"), "iOS" stays.
  return tags
    .map((tag) => (tag === tag.toLowerCase() ? tag.charAt(0).toUpperCase() + tag.slice(1) : tag))
    .join(", ");
}

/** Anyone edits their own profile; the owner edits anyone's. The host checks the same. */
export function avalonMayEditProfile(input: {
  readonly viewerPersonId: string | null;
  readonly ownerPersonId: string | null;
  readonly personId: string;
  /** The host's word on it (`AvalonPersonProfile.canEdit`); older hosts don't send it. */
  readonly canEdit?: boolean | undefined;
}): boolean {
  if (input.canEdit !== undefined) return input.canEdit;
  return (
    input.viewerPersonId !== null &&
    (input.viewerPersonId === input.personId || input.viewerPersonId === input.ownerPersonId)
  );
}

/**
 * The viewer's own profile while they own the company, nobody has said their name and a teammate
 * is there to read "Owner" for them; else null. They are asked for it once, on web and phone.
 */
export function avalonOwnerToName(
  held: Pick<AvalonPeopleProfilesResult, "profiles" | "ownerPersonId"> | null,
  viewerPersonId: string | null,
): AvalonPersonProfile | null {
  if (held === null || held.ownerPersonId !== viewerPersonId) return null;
  const mine = held.profiles.find((profile) => profile.personId === viewerPersonId);
  const read = held.profiles.some(
    (profile) => profile.personId !== viewerPersonId && profile.removed !== true,
  );
  return read &&
    mine !== undefined &&
    mine.displayName === AVALON_OWNER_NAME_UNSET &&
    avalonMayEditProfile({
      ...held,
      viewerPersonId,
      personId: mine.personId,
      canEdit: mine.canEdit,
    })
    ? mine
    : null;
}

/** A teammate's profile offers Message while they're on the team; never on your own. */
export const avalonProfileOffersMessage = (input: {
  readonly mine: boolean;
  readonly profile: Pick<AvalonPersonProfile, "personId" | "removed"> | null;
}): boolean => !input.mine && input.profile !== null && input.profile.removed !== true;

export interface AvalonProfileDraft {
  readonly displayName: string;
  readonly tags: string;
  readonly skills: string;
  readonly talkStyle: string;
  readonly days: ReadonlyArray<number>;
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  readonly quietOn: boolean;
  readonly quietFrom: string;
  readonly quietTo: string;
}

/**
 * What a profile's quiet hours mean when the person set none: the company's quiet hours
 * (`AvalonPeopleProfilesResult.quietHours`).
 */
export interface AvalonProfileHolding {
  readonly companyQuiet?: AvalonPersonQuietHours | undefined;
  readonly companyZone?: string | null;
  readonly isOwner: boolean;
}

const AVALON_QUIET_DEFAULT: AvalonPersonQuietHours = { from: "22:00", to: "07:00" };
const AVALON_QUIET_OFF: AvalonPersonQuietHours = { from: "00:00", to: "00:00" };

const avalonQuietIsOn = (quiet: AvalonPersonQuietHours): boolean => quiet.from !== quiet.to;

/** The quiet hours a draft saves: equal midnight times when switched off. */
export function avalonDraftQuietHours(
  draft: Pick<AvalonProfileDraft, "quietOn" | "quietFrom" | "quietTo">,
): AvalonPersonQuietHours {
  return draft.quietOn ? { from: draft.quietFrom, to: draft.quietTo } : AVALON_QUIET_OFF;
}

/**
 * Switches a profile draft's quiet hours on or off. Turning on fills 22:00–07:00 when no span is
 * held; turning off keeps the held times so toggling back in the same form brings them back.
 */
export function avalonSetQuietOn<
  T extends Pick<AvalonProfileDraft, "quietOn" | "quietFrom" | "quietTo">,
>(draft: T, on: boolean): T {
  if (!on) return { ...draft, quietOn: false };
  const hasSpan =
    TIME.test(draft.quietFrom) && TIME.test(draft.quietTo) && draft.quietFrom !== draft.quietTo;
  return hasSpan
    ? { ...draft, quietOn: true }
    : {
        ...draft,
        quietOn: true,
        quietFrom: AVALON_QUIET_DEFAULT.from,
        quietTo: AVALON_QUIET_DEFAULT.to,
      };
}

/** Their quiet hours, as they stand. Quiet hours hold only once configured; equal times mean off. */
function avalonProfileQuiet(profile: AvalonPersonProfile, holding: AvalonProfileHolding) {
  return profile.quietHours ?? holding.companyQuiet ?? AVALON_QUIET_OFF;
}

/** As in personQuietSettings, the owner uses company time even with a different profile zone. */
export function avalonQuietSource(
  profile: AvalonPersonProfile,
  holding: AvalonProfileHolding,
  locale?: string,
  resolve: M = mSource,
  draft?: AvalonProfileDraft,
): string {
  const quiet = avalonProfileQuiet(profile, holding);
  const effective = draft === undefined ? quiet : avalonDraftQuietHours(draft);
  const inherited =
    profile.quietHours === undefined &&
    (draft === undefined || (effective.from === quiet.from && effective.to === quiet.to));
  const source = inherited ? resolve(msg("Company default")) : resolve(msg("Custom hours"));
  const personal = draft === undefined ? profile.timeZone : draft.timeZone.trim() || null;
  const zone = holding.isOwner ? holding.companyZone : (personal ?? holding.companyZone);
  return `${source} · ${zone ? avalonZoneLabel(zone, locale) : resolve(msg("Company time zone"))}`;
}

export function avalonQuietLine(
  profile: AvalonPersonProfile,
  holding: AvalonProfileHolding,
  locale?: string,
  resolve: M = mSource,
  draft?: AvalonProfileDraft,
): string {
  const quiet =
    draft === undefined ? avalonProfileQuiet(profile, holding) : avalonDraftQuietHours(draft);
  if (!avalonQuietIsOn(quiet)) return resolve(msg("Off"));
  const span = avalonClockSpan(quiet.from, quiet.to, locale);
  return `${span} · ${avalonQuietSource(profile, holding, locale, resolve, draft)}`;
}

/** Settings › Notifications: the quiet hours that apply to someone. */
export const AVALON_QUIET_NOTIFICATIONS = {
  title: "Quiet hours",
  arrive: AVALON_PROFILE_COPY.quietHint,
  change: "Change your quiet hours",
} as const;

/** Where the platform can't list its zones (Hermes), the ones most teams are in. */
const COMMON_TIME_ZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Riyadh",
  "Asia/Bangkok",
  "Asia/Ho_Chi_Minh",
  "Asia/Karachi",
  "Asia/Dhaka",
  "Asia/Kathmandu",
  "Asia/Colombo",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Manila",
  "Asia/Hong_Kong",
  "Asia/Shanghai",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Australia/Perth",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Pacific/Auckland",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Amsterdam",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Stockholm",
  "Europe/Warsaw",
  "Europe/Athens",
  "Europe/Helsinki",
  "Europe/Kyiv",
  "Europe/Istanbul",
  "Europe/Moscow",
  "Africa/Cairo",
  "Africa/Lagos",
  "Africa/Nairobi",
  "Africa/Johannesburg",
  "America/Sao_Paulo",
  "America/Buenos_Aires",
  "America/Santiago",
  "America/Bogota",
  "America/Lima",
  "America/Mexico_City",
  "America/New_York",
  "America/Toronto",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Vancouver",
  "America/Halifax",
  "America/St_Johns",
  "America/Puerto_Rico",
  "America/Winnipeg",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
];

const platformTimeZones = (): ReadonlyArray<string> => {
  try {
    const listed = Intl.supportedValuesOf("timeZone");
    // Browsers list no UTC; the fallback list ends with it, so every platform offers it.
    return listed.length > 0 ? [...listed, "UTC"] : COMMON_TIME_ZONES;
  } catch {
    return COMMON_TIME_ZONES;
  }
};

const AVALON_TIME_ZONES_SHOWN = 40;

/**
 * Time zones to pick from, matching `query` ("new york" finds America/New_York): this device's
 * first, then the one held, then the rest. The held one is kept even if the list lacks it.
 */
export function avalonTimeZoneChoices(held: string, query: string): ReadonlyArray<string> {
  const words = query
    .trim()
    .toLowerCase()
    .replace(/[\s_/]+/g, " ");
  const all = [
    ...new Set([deviceTimeZone(), held, ...platformTimeZones()].map(avalonZoneName)),
  ].filter((zone) => zone.trim() !== "");
  return all
    .filter((zone) => words === "" || avalonZoneSearchText(zone).includes(words))
    .slice(0, AVALON_TIME_ZONES_SHOWN);
}

const deviceTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

export const avalonProfileKeys = (
  mine: boolean,
): ReadonlyArray<AvalonDraftGroup<AvalonProfileDraft>> =>
  mine
    ? ["displayName", "tags", "skills", "talkStyle", ["days", "start", "end", "timeZone"]]
    : ["displayName", "tags", "skills", ["days", "start", "end", "timeZone"]];

export const avalonProfileLabels = (m: M) => ({
  displayName: AVALON_PROFILE_COPY.nameLabel,
  tags: AVALON_PROFILE_COPY.tagsLabel,
  skills: AVALON_PROFILE_COPY.skillsLabel,
  talkStyle: AVALON_PROFILE_COPY.talkLabel,
  days: AVALON_PROFILE_COPY.hoursLabel,
  start: m(msg("From")),
  end: m(msg("Until")),
  timeZone: AVALON_PROFILE_COPY.timeZoneLabel,
});

export function avalonProfileDraft(
  profile: AvalonPersonProfile,
  holding: AvalonProfileHolding = { isOwner: false },
): AvalonProfileDraft {
  const quiet = avalonProfileQuiet(profile, holding);
  const quietOn = avalonQuietIsOn(quiet);
  return {
    quietOn,
    quietFrom: quietOn ? quiet.from : AVALON_QUIET_DEFAULT.from,
    quietTo: quietOn ? quiet.to : AVALON_QUIET_DEFAULT.to,
    displayName: profile.displayName,
    tags: profile.roleTags.join(", "),
    skills: profile.skills,
    talkStyle: profile.talkStyle ?? "",
    days: [...(profile.workHours?.days ?? [])].sort((a, b) => a - b),
    start: profile.workHours?.start ?? "09:00",
    end: profile.workHours?.end ?? "18:00",
    timeZone: profile.timeZone ?? "",
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * What changed, for `avalon.people.updateProfile`, or a problem to show. Hours are saved only once
 * days are picked; no days clears them.
 */
export function avalonProfileChanges(
  profile: AvalonPersonProfile,
  draft: AvalonProfileDraft,
  /** Only the person sets their quiet hours; others' saves leave them alone. */
  holding?: AvalonProfileHolding & { readonly mine: boolean },
):
  | {
      readonly ok: true;
      readonly changes: {
        displayName?: string;
        roleTags?: ReadonlyArray<string>;
        skills?: string;
        talkStyle?: string;
        timeZone?: string | null;
        workHours?: AvalonWorkHours | null;
        quietHours?: AvalonPersonQuietHours;
      };
    }
  | { readonly ok: false; readonly problem: string } {
  const current = avalonProfileDraft(profile, holding);
  const kept = <K extends keyof AvalonProfileDraft>(k: K) => draft[k] === current[k];
  const displayName = draft.displayName.trim();
  if (displayName === "") return { ok: false, problem: "Add a name." };
  if (displayName.length > AVALON_PROFILE_NAME_MAX)
    return { ok: false, problem: `Keep the name under ${AVALON_PROFILE_NAME_MAX} characters.` };
  const skills = draft.skills.trim();
  if (skills.length > AVALON_PROFILE_SKILLS_MAX)
    return { ok: false, problem: `Keep skills under ${AVALON_PROFILE_SKILLS_MAX} characters.` };
  const talkStyle = draft.talkStyle.trim();
  if (talkStyle.length > AVALON_PROFILE_TALK_MAX)
    return { ok: false, problem: `Keep this under ${AVALON_PROFILE_TALK_MAX} characters.` };
  if (draft.days.length > 0 && (!TIME.test(draft.start) || !TIME.test(draft.end)))
    return { ok: false, problem: "Write times as 24-hour HH:MM, such as 09:30." };
  const mine = holding?.mine === true;
  if (mine && draft.quietOn && (!TIME.test(draft.quietFrom) || !TIME.test(draft.quietTo)))
    return { ok: false, problem: "Write quiet hours as 24-hour HH:MM, such as 22:00." };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const currentQuiet = holding === undefined ? undefined : avalonProfileQuiet(profile, holding);
  const rawQuiet = avalonDraftQuietHours(draft);
  const quietHours = avalonQuietIsOn(rawQuiet) ? rawQuiet : AVALON_QUIET_OFF;
  const quietUnchanged =
    currentQuiet === undefined ||
    same(quietHours, currentQuiet) ||
    (!avalonQuietIsOn(quietHours) && !avalonQuietIsOn(currentQuiet));
  const roleTags = kept("tags") ? profile.roleTags : avalonParseRoleTags(draft.tags);
  const sortedDays = [...new Set(draft.days)].sort((a, b) => a - b);
  const workHours: AvalonWorkHours | null =
    sortedDays.length === 0 ? null : { days: sortedDays, start: draft.start, end: draft.end };
  const hoursSame = same(sortedDays, current.days) && kept("start") && kept("end");
  const timeZone = draft.timeZone.trim() === "" ? null : draft.timeZone.trim();
  return {
    ok: true,
    changes: {
      ...(kept("displayName") || displayName === profile.displayName ? {} : { displayName }),
      ...(same(roleTags, profile.roleTags) ? {} : { roleTags }),
      ...(kept("skills") || skills === profile.skills ? {} : { skills }),
      ...(kept("talkStyle") || talkStyle === (profile.talkStyle ?? "") ? {} : { talkStyle }),
      ...(kept("timeZone") || timeZone === profile.timeZone ? {} : { timeZone }),
      ...(hoursSame || same(workHours, profile.workHours) ? {} : { workHours }),
      ...(!mine || quietUnchanged ? {} : { quietHours }),
    },
  };
}

export interface AvalonTeamAgentChoice {
  readonly agentId: AvalonAgentId | null;
  readonly label: string;
  readonly suggested: boolean;
}

/** Off, then the owner's live agents, the Chief of staff marked as the suggestion. */
export function avalonTeamAgentChoices(
  leads: ReadonlyArray<AvalonLeadProfile>,
): ReadonlyArray<AvalonTeamAgentChoice> {
  const live = leads.filter((lead) => lead.retired === undefined);
  const chief = live.find((lead) => lead.domain === "chief-of-staff") ?? null;
  return [
    { agentId: null, label: AVALON_TEAM_AGENT_COPY.off, suggested: false },
    ...live.map((lead) => ({
      agentId: lead.agentId,
      label: lead.name,
      suggested: lead.agentId === chief?.agentId,
    })),
  ];
}

export const AVALON_COMPANY_CHAT_COPY = {
  label: "Company chat",
  detail:
    "One chat with everyone on the team and your agents. The one you pick answers when nobody is named.",
  failed: "Couldn't change the company chat.",
} as const;

/** "Chief of staff", or "Off" when there is none or it was retired. */
export function avalonTeamAgentLabel(
  leads: ReadonlyArray<AvalonLeadProfile>,
  teamAgentId: string | null | undefined,
): string {
  return (
    leads.find((lead) => lead.agentId === teamAgentId && lead.retired === undefined)?.name ??
    AVALON_TEAM_AGENT_COPY.off
  );
}

/** The seed an avatar of this person carries, wherever it shows. */
export const avalonPersonSeed = (personId: string) => `person:${personId}`;

/** What a person's avatar draws: their picture when they chose one, else their name's initials. */
export interface AvalonPersonFace {
  readonly name: string;
  readonly picture: string | null;
}

/** People's names and chosen pictures, by avatar seed, for every avatar slot to read. */
export function createAvalonPeopleFaces() {
  let bySeed: ReadonlyMap<string, AvalonPersonFace> = new Map();
  const listeners = new Set<() => void>();
  const same = (a: AvalonPersonFace | undefined, b: AvalonPersonFace) =>
    a !== undefined && a.name === b.name && a.picture === b.picture;
  return {
    /** Replaces them all; a no-op when nothing changed, so readers don't repaint. */
    set: (next: ReadonlyMap<string, AvalonPersonFace>) => {
      if (
        next.size === bySeed.size &&
        [...next].every(([seed, face]) => same(bySeed.get(seed), face))
      )
        return;
      bySeed = next;
      for (const listener of listeners) listener();
    },
    get: (seed: string) => bySeed.get(seed),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
