/**
 * Kin's navigation, one model for web and phone: the five destinations, and what Settings (the
 * gear on Chats) holds for each person.
 */

import {
  kinPrimarySpace,
  type KinShell,
  type KinSpaceBar,
  type KinSpaceListResult,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { kinSectionName, kinSectionOn } from "./kinShell.ts";
import { KIN_RULES_COPY } from "./kinRules.ts";
import { KIN_WATCH_LOG_TITLE } from "./kinWatches.ts";

export type KinDestination = "chats" | "tasks" | "money" | "clients" | "files";

export { kinPrimarySpace };

type ListedSpace = (typeof KinSpaceListResult.Type.spaces)[number];
export type KinNavigationSpace = Pick<
  ListedSpace,
  "id" | "name" | "shared" | "archived" | "customized"
> &
  Partial<Pick<ListedSpace, "mine">>;

export function kinPrimaryLayout(
  spaces: readonly KinNavigationSpace[],
  destination: KinDestination,
  seesClients = true,
) {
  if (!kinPrimarySpace(destination)) return null;
  if (destination === "clients" && !seesClients) return null;
  const space = spaces.find((item) => item.id === destination && !item.archived);
  if (!space) return null;
  return { name: space.name, customized: space.customized === true || space.mine === true };
}

const KIN_DESTINATION_NAMES: Readonly<Record<KinDestination, string>> = {
  chats: "Chats",
  tasks: "Tasks",
  money: "Money",
  clients: "Clients",
  files: "Files",
};

/** A destination's name as this company says it: Clients renamed reads "Patients". */
export const kinDestinationName = (
  destination: KinDestination,
  shell: KinShell | null | undefined,
): string =>
  destination === "clients" ? kinSectionName(shell, "clients") : KIN_DESTINATION_NAMES[destination];

/** A newer Spaces answer can drop a place before the old destinations refresh. Hosts
 * without primary Spaces keep their place links; a lead can still open Projects in Clients' slot. */
export function kinSpaceDestinations(
  destinations: readonly KinDestination[],
  directory: {
    readonly spaces: readonly KinNavigationSpace[];
    readonly bar?: KinSpaceBar | undefined;
  } | null,
  seesClients: boolean,
) {
  if (!directory?.bar) return destinations;
  const { spaces } = directory;
  if (!spaces.some(({ id }) => id === "tasks")) return destinations;
  return destinations.filter(
    (place) =>
      (place !== "money" && place !== "clients") ||
      spaces.some(({ id }) => id === place) ||
      (place === "clients" && kinPlaceSpace(spaces, place, seesClients) !== null),
  );
}

/** A lead without general client access opens Projects in the Clients position. */
export function kinPlaceSpace(
  spaces: ReadonlyArray<KinNavigationSpace>,
  destination: KinDestination,
  seesClients: boolean,
): { readonly space: string; readonly name: string | null } | null {
  const projects = spaces.find((space) => space.id === "projects" && !space.archived);
  if (destination === "clients" && !seesClients && projects !== undefined)
    return { space: projects.id, name: projects.name };
  const layout = kinPrimaryLayout(spaces, destination, seesClients);
  if (layout === null) return null;
  return { space: destination, name: layout.customized ? layout.name : null };
}

/**
 * Whether a Space this viewer has gets no row of its own in the nav or the palette: Projects
 * while it stands in Clients' place, and Prospects for anyone without every client, as on the
 * phone. A layout is a preference, never a grant.
 */
export function kinSpaceFolded(
  space: KinNavigationSpace,
  destinations: ReadonlyArray<KinDestination>,
  seesClients: boolean,
): boolean {
  const clients = destinations.includes("clients");
  if (space.id === "prospects") return !(clients && seesClients);
  return space.id === "projects" && !space.archived && clients && !seesClients;
}

/**
 * A Space's name in the nav and the palette: a place's starter, archived or not, goes by the
 * place's name as this company says it ("Patients"); one the viewer or the team renamed keeps its own.
 */
export function kinSpaceName(space: KinNavigationSpace, shell: KinShell | null | undefined) {
  const place = kinPrimarySpace(space.id);
  return place === null || space.customized === true || space.mine === true
    ? space.name
    : kinDestinationName(place, shell);
}

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export interface KinPlacesRefused {
  readonly money: boolean;
  readonly clients: boolean;
}

/**
 * Chats, then Tasks when the viewer may read Work, then each place the host hasn't refused: every
 * one for the owner or a co-owner, for anyone else the ones the host says they reach, none until
 * it has. A place whose section the company turned off is gone for everyone. Files is everyone's
 * who reads Work. A destination the viewer can't open is absent, never disabled.
 */
export function kinDestinations(input: {
  readonly work: boolean;
  readonly ownerLevel: boolean;
  readonly refused: KinPlacesRefused;
  readonly reaches: KinPlacesRefused | null;
  readonly shell?: KinShell | null | undefined;
}): ReadonlyArray<KinDestination> {
  if (!input.work) return ["chats"];
  const shown = (place: keyof KinPlacesRefused) =>
    kinSectionOn(input.shell, place) &&
    !input.refused[place] &&
    (input.ownerLevel || input.reaches?.[place] === true);
  return [
    "chats",
    "tasks",
    ...(shown("money") ? (["money"] as const) : []),
    ...(shown("clients") ? (["clients"] as const) : []),
    "files",
  ];
}

/**
 * The dock to draw: the live one once the host has said who this is; until then the one this device
 * last drew, so a cold start offline keeps its places; Chats alone with neither. Each place still
 * reads live and says offline or loading, never refused, until the host answers.
 */
export function kinDockShown<Tab extends string = KinDestination>(input: {
  readonly live: ReadonlyArray<Tab> | null;
  readonly cached: ReadonlyArray<Tab> | null;
}): { readonly tabs: ReadonlyArray<Tab | "chats">; readonly known: boolean } {
  return { tabs: input.live ?? input.cached ?? ["chats"], known: input.live !== null };
}

/**
 * The tab to show for the one the person is in. Only the host taking that place away moves them
 * (`leave`: to Chats, for good); a place not known yet shows Chats meanwhile and comes back, and a
 * place appearing never opens itself.
 */
export function kinDockSelection<Tab extends string = KinDestination>(input: {
  readonly held: Tab;
  readonly tabs: ReadonlyArray<Tab>;
  readonly known: boolean;
}): { readonly shown: Tab | "chats"; readonly leave: boolean } {
  if (input.tabs.includes(input.held)) return { shown: input.held, leave: false };
  return { shown: "chats", leave: input.known };
}

/**
 * Where system Back goes from the home's dock: from any other tab to Chats, the start tab, and
 * only from Chats out of the app (null).
 */
export const kinDockBack = <Tab extends string>(shown: Tab | "chats"): "chats" | null =>
  shown === "chats" ? null : "chats";

/**
 * The web's rule for the place in its address, where the phone has `kinDockSelection`: it never
 * navigates. The page follows the host both ways where it is: its content while the place is this
 * person's, its refusal once the host has said it isn't, its own loading until the host has said.
 */
export function kinPlaceInPlace(input: {
  readonly held: KinDestination;
  readonly tabs: ReadonlyArray<KinDestination>;
  readonly known: boolean;
}): "shown" | "refused" | "pending" {
  if (input.tabs.includes(input.held)) return "shown";
  return input.known ? "refused" : "pending";
}

export type KinSettingsPage =
  | "profile"
  | "notifications"
  | "appearance"
  | "team"
  | "agents"
  | "check-ins"
  | "watches"
  | "connections"
  | "sections"
  | "deals"
  | "memory"
  | "rules"
  | "company"
  | "host"
  | "recommendations";

const KIN_SETTINGS_PAGES: ReadonlyArray<KinSettingsPage> = [
  "profile",
  "notifications",
  "appearance",
  "team",
  "agents",
  "check-ins",
  "watches",
  "connections",
  "sections",
  "deals",
  "memory",
  "rules",
  "company",
  "host",
  "recommendations",
];

export const KIN_SETTINGS_PAGE_TITLES: Readonly<Record<KinSettingsPage, string>> = {
  profile: "Profile",
  notifications: "Notifications",
  appearance: "Appearance",
  team: "Team",
  agents: "Agents",
  "check-ins": "Check-ins",
  watches: KIN_WATCH_LOG_TITLE,
  connections: "Connections",
  sections: "Sections",
  deals: "Deals",
  memory: "Memory",
  rules: KIN_RULES_COPY.title,
  company: "Company details",
  host: "Avalon Flow's computer",
  recommendations: "Recommendations",
};

/**
 * The seven pages Settings lists. Each holds one or more of the pages above as its tabs, so every
 * older address (`?settings=memory`) still opens, now as a tab of the page that holds it.
 */
export type KinSettingsHub =
  | "profile"
  | "notifications"
  | "team"
  | "agents"
  | "workspace"
  | "connections"
  | "activity";

const KIN_SETTINGS_HUB_PAGES: Readonly<Record<KinSettingsHub, ReadonlyArray<KinSettingsPage>>> = {
  profile: ["profile", "appearance"],
  notifications: ["notifications"],
  team: ["team"],
  agents: ["agents", "check-ins", "rules", "memory", "recommendations"],
  workspace: ["company", "sections", "deals"],
  connections: ["connections"],
  activity: ["watches", "host"],
};

const KIN_SETTINGS_HUB_TITLES: Readonly<Record<KinSettingsHub, string>> = {
  profile: msg("Profile"),
  notifications: msg("Notifications"),
  team: msg("Team"),
  agents: msg("Agents & automation"),
  workspace: msg("Workspace"),
  connections: msg("Connections"),
  activity: msg("Activity & host"),
};

const KIN_SETTINGS_HUBS = Object.keys(KIN_SETTINGS_HUB_PAGES) as ReadonlyArray<KinSettingsHub>;

const isKinSettingsHub = (raw: string | undefined): raw is KinSettingsHub =>
  KIN_SETTINGS_HUBS.some((hub) => hub === raw);

/** The hub that holds a page. */
export const kinSettingsHubOf = (page: KinSettingsPage): KinSettingsHub =>
  KIN_SETTINGS_HUBS.find((hub) => KIN_SETTINGS_HUB_PAGES[hub].includes(page)) ?? "profile";

export interface KinSettingsHubEntry {
  readonly id: KinSettingsHub;
  /** The hub's name, or its one page's name when this person sees only that one. */
  readonly title: string;
  /** Its tabs this person may open, in order; never empty. */
  readonly pages: ReadonlyArray<KinSettingsPage>;
}

export type KinSettingsGroupId = "you" | "company" | "computer";

const KIN_SETTINGS_GROUP_TITLES: Readonly<Record<KinSettingsGroupId, string>> = {
  you: "You",
  company: "Company",
  computer: "This computer",
};

export interface KinSettingsGroup {
  readonly id: KinSettingsGroupId;
  readonly title: string;
  /** Kin's own pages. This computer has none: its rows are the app's own settings. */
  readonly pages: ReadonlyArray<KinSettingsPage>;
  /** The same pages, as Settings lists them: each hub once, its pages as tabs. */
  readonly hubs: ReadonlyArray<KinSettingsHubEntry>;
}

function kinSettingsGroup(
  id: KinSettingsGroupId,
  shown: ReadonlyArray<KinSettingsPage>,
): KinSettingsGroup {
  const hubs = KIN_SETTINGS_HUBS.flatMap((hub): ReadonlyArray<KinSettingsHubEntry> => {
    const pages = KIN_SETTINGS_HUB_PAGES[hub].filter((page) => shown.includes(page));
    const [only] = pages;
    if (only === undefined) return [];
    const title =
      pages.length === 1 && only !== hub
        ? KIN_SETTINGS_PAGE_TITLES[only]
        : KIN_SETTINGS_HUB_TITLES[hub];
    return [{ id: hub, title, pages }];
  });
  return {
    id,
    title: KIN_SETTINGS_GROUP_TITLES[id],
    pages: hubs.flatMap((hub) => hub.pages),
    hubs,
  };
}

/**
 * What Settings holds for this person. Everyone has You and their permitted Company pages. This
 * computer (the app's own settings) shows only where the session can open them. `notifications`
 * says whether this surface has Kin notifications to set; `recommendations` whether they may see
 * what Kin suggested; `rules` whether they may change the standing rules.
 */
export function kinSettingsGroups(input: {
  readonly ownerLevel: boolean;
  readonly computer: boolean;
  readonly notifications: boolean;
  readonly recommendations: boolean;
  readonly company?: boolean;
  /** The company's deal stages: the owner level changes them, a teammate with Clients on reads. */
  readonly deals?: boolean;
  readonly agents?: boolean;
  readonly rules?: boolean;
  /** The owner level, or a teammate handed `people`: `inviteCreate.permissionAtom`. */
  readonly team?: boolean;
}): ReadonlyArray<KinSettingsGroup> {
  const you = kinSettingsGroup("you", [
    "profile",
    "appearance",
    ...(input.notifications ? (["notifications"] as const) : []),
  ]);
  // A teammate's What Kin checked holds the watches on their own things, or says there are none;
  // their Connections holds only their own mailbox.
  if (!input.ownerLevel)
    return [
      you,
      kinSettingsGroup("company", [
        ...(input.team === true ? (["team"] as const) : []),
        ...(input.company === true ? (["company", "host"] as const) : []),
        ...(input.recommendations ? (["recommendations"] as const) : []),
        ...(input.agents === true ? (["agents", "check-ins"] as const) : []),
        ...(input.rules === true ? (["rules"] as const) : []),
        ...(input.deals === true ? (["deals"] as const) : []),
        "watches",
        "connections",
      ]),
    ];
  return [
    you,
    kinSettingsGroup("company", [
      "team",
      "agents",
      "check-ins",
      ...(input.rules === true ? (["rules"] as const) : []),
      "memory",
      ...(input.recommendations ? (["recommendations"] as const) : []),
      "company",
      "sections",
      "deals",
      "connections",
      "watches",
      "host",
    ]),
    ...(input.computer
      ? [
          {
            id: "computer" as const,
            title: KIN_SETTINGS_GROUP_TITLES.computer,
            pages: [],
            hubs: [],
          },
        ]
      : []),
  ];
}

/** A row on the phone's Settings, which keeps what is used in the day; web keeps every page. */
export type KinPhoneSettingsRow =
  | "profile"
  | "notifications"
  | "appearance"
  | "team"
  | "agents"
  | "aiAccounts"
  | "rules"
  | "memory"
  | "company"
  | "sections"
  | "deals"
  | "watches"
  | "mailRules"
  | "host"
  | "mailbox"
  | "stop";

/**
 * The phone's Settings rows above its briefs (You) and below them (Company). A teammate has You,
 * What Kin checked, their own mail rules (shown only to a mailbox holder) and the pages of what an
 * owner handed them, gated as `kinSettingsGroups` gates them on web. Set-up pages live on the computer.
 */
export function kinPhoneSettingsRows(input: {
  readonly ownerLevel: boolean;
  readonly rules?: boolean;
  /** Whether this session may sign the host's AI accounts in or out (`providers:manage`). */
  readonly aiAccounts?: boolean;
  /** A teammate handed `people`: `inviteCreate.permissionAtom`. */
  readonly team?: boolean;
  /** A teammate handed `agents`: `leadCreate.permissionAtom`. */
  readonly agents?: boolean;
  /** A teammate handed `company`: `companyRead.permissionAtom`. */
  readonly company?: boolean;
}): {
  readonly you: ReadonlyArray<KinPhoneSettingsRow>;
  readonly company: ReadonlyArray<KinPhoneSettingsRow>;
} {
  return {
    you: ["profile", "notifications", "appearance", "mailbox"],
    company: input.ownerLevel
      ? [
          "team",
          "agents",
          ...(input.aiAccounts === true ? (["aiAccounts"] as const) : []),
          ...(input.rules === true ? (["rules"] as const) : []),
          "memory",
          "company",
          "sections",
          "deals",
          "watches",
          "mailRules",
          "host",
          "stop",
        ]
      : [
          ...(input.team === true ? (["team"] as const) : []),
          ...(input.agents === true ? (["agents"] as const) : []),
          ...(input.rules === true ? (["rules"] as const) : []),
          ...(input.company === true ? (["company"] as const) : []),
          "watches",
          "mailRules",
          ...(input.company === true ? (["host", "stop"] as const) : []),
        ],
  };
}

// Settings in four groups, on web and phone alike. The pages, hubs and rows above keep their
// addresses; these only say which group lists each.

export type KinSettingsSection = "account" | "teamAgents" | "workspace" | "system";

export const KIN_SETTINGS_SECTIONS: ReadonlyArray<KinSettingsSection> = [
  "account",
  "teamAgents",
  "workspace",
  "system",
];

export const KIN_SETTINGS_SECTION_TITLES: Readonly<Record<KinSettingsSection, string>> = {
  account: msg("Account"),
  teamAgents: msg("Team & Agents"),
  workspace: msg("Workspace"),
  system: msg("System"),
};

const KIN_SETTINGS_HUB_SECTION: Readonly<Record<KinSettingsHub, KinSettingsSection>> = {
  profile: "account",
  notifications: "account",
  team: "teamAgents",
  agents: "teamAgents",
  workspace: "workspace",
  connections: "workspace",
  activity: "system",
};

const KIN_PHONE_ROW_SECTION: Readonly<Record<KinPhoneSettingsRow, KinSettingsSection>> = {
  profile: "account",
  notifications: "account",
  appearance: "account",
  mailbox: "account",
  team: "teamAgents",
  agents: "teamAgents",
  aiAccounts: "teamAgents",
  rules: "teamAgents",
  memory: "teamAgents",
  company: "workspace",
  sections: "workspace",
  deals: "workspace",
  mailRules: "workspace",
  watches: "system",
  host: "system",
  stop: "system",
};

/** The group that lists a page, so a deep link opens with its group in view. */
export const kinSettingsSectionOf = (page: KinSettingsPage): KinSettingsSection =>
  KIN_SETTINGS_HUB_SECTION[kinSettingsHubOf(page)];

export interface KinSettingsSectionEntry<Item> {
  readonly id: KinSettingsSection;
  readonly title: string;
  /** Never empty: a group with nothing this person may open isn't listed. */
  readonly items: ReadonlyArray<Item>;
}

function kinSections<Item>(
  items: ReadonlyArray<Item>,
  sectionOf: (item: Item) => KinSettingsSection,
): ReadonlyArray<KinSettingsSectionEntry<Item>> {
  return KIN_SETTINGS_SECTIONS.flatMap((id) => {
    const held = items.filter((item) => sectionOf(item) === id);
    return held.length === 0 ? [] : [{ id, title: KIN_SETTINGS_SECTION_TITLES[id], items: held }];
  });
}

/**
 * Web's Settings hub in four groups: each hub `kinSettingsGroups` gives this person, once, under
 * its group. This computer's own settings, where the session may open them, sit under System.
 */
export function kinSettingsSections(groups: ReadonlyArray<KinSettingsGroup>): {
  readonly sections: ReadonlyArray<KinSettingsSectionEntry<KinSettingsHubEntry>>;
  readonly computer: boolean;
} {
  return {
    sections: kinSections(
      groups.flatMap((group) => group.hubs),
      (hub) => KIN_SETTINGS_HUB_SECTION[hub.id],
    ),
    computer: groups.some((group) => group.id === "computer"),
  };
}

export type KinSettingsMenuId =
  | "profile"
  | "team"
  | "rules"
  | "workspace"
  | "connections"
  | "activity";

export interface KinSettingsMenuEntry {
  readonly id: KinSettingsMenuId;
  readonly section: KinSettingsSection;
  readonly title: string;
  /** The pages this person may open, in order; never empty, at most 3 tabs. */
  readonly pages: ReadonlyArray<KinSettingsPage>;
  /** True when only one page is shown and it is not this entry's own namesake. */
  readonly singleOther: boolean;
}

const KIN_SETTINGS_MENU_SPEC: ReadonlyArray<{
  readonly id: KinSettingsMenuId;
  readonly section: KinSettingsSection;
  readonly title: string;
  readonly pages: ReadonlyArray<KinSettingsPage>;
}> = [
  {
    id: "profile",
    section: "account",
    title: msg("Profile"),
    pages: ["profile", "appearance", "notifications"],
  },
  {
    id: "team",
    section: "teamAgents",
    title: msg("Team & agents"),
    pages: ["team", "agents", "check-ins"],
  },
  {
    id: "rules",
    section: "teamAgents",
    title: msg("Rules & memory"),
    pages: ["rules", "memory", "recommendations"],
  },
  {
    id: "workspace",
    section: "workspace",
    title: msg("Workspace"),
    pages: ["company", "sections", "deals"],
  },
  {
    id: "connections",
    section: "workspace",
    title: msg("Connections"),
    pages: ["connections"],
  },
  {
    id: "activity",
    section: "system",
    title: msg("Activity & host"),
    pages: ["watches", "host"],
  },
];

/**
 * Web's Settings menu: four groups, at most six entries, at most three tabs in one. Every page
 * keeps its own address; an entry lists only the pages this person may open, and an entry left
 * with one non-namesake page goes by that page's name.
 */
export function kinSettingsMenuEntries(
  groups: ReadonlyArray<KinSettingsGroup>,
): ReadonlyArray<KinSettingsMenuEntry> {
  const shown = new Set(groups.flatMap((group) => group.pages));
  return KIN_SETTINGS_MENU_SPEC.flatMap((entry) => {
    const pages = entry.pages.filter((page) => shown.has(page));
    const [only] = pages;
    if (only === undefined) return [];
    const singleOther = pages.length === 1 && only !== entry.id;
    return [
      {
        id: entry.id,
        section: entry.section,
        pages,
        singleOther,
        title: singleOther ? KIN_SETTINGS_PAGE_TITLES[only] : entry.title,
      },
    ];
  });
}

/** The phone's Settings rows (`kinPhoneSettingsRows`) in the same four groups. */
export function kinPhoneSettingsSections(
  rows: ReturnType<typeof kinPhoneSettingsRows>,
): ReadonlyArray<KinSettingsSectionEntry<KinPhoneSettingsRow>> {
  return kinSections([...rows.you, ...rows.company], (row) => KIN_PHONE_ROW_SECTION[row]);
}

/** Where the phone says what moved off it, written once so web and phone can both show it. */
export const KIN_SET_UP_ON_COMPUTER = {
  line: "Connections, the daily limit, brand and templates, and an agent's character and model are set up in Avalon Flow on your computer.",
  agents:
    "The model new agents start on, and agents on other providers, are set up in Avalon Flow on your computer.",
  checkInAdd:
    "New check-ins, what one is for, and removing one are set up in Avalon Flow on your computer.",
  githubApp: "The GitHub App is created in Avalon Flow on your computer.",
} as const;

/** The first tap can request permission instead of opening system settings. */
export const KIN_NOTIFICATIONS_OPENS = "Allow alerts or change them in your phone’s settings.";

/** Who is in the Team room, said plainly on its details page; the company chat holds everyone. */
export const KIN_TEAM_ROOM_TEAMMATES = {
  title: "Teammates",
  notIn:
    "Teammates aren't in the Team room. It's where you and your agents talk things over. To talk with everyone, open the company chat to teammates.",
  companyOn: (agent: string) =>
    `Teammates aren't in the Team room. They talk with you and your agents in the company chat, where ${agent} answers.`,
} as const;

/** A Settings address this person may open, a page or a hub; anything else lands on their profile. */
export function kinSettingsPageOf(
  raw: string | undefined,
  groups: ReadonlyArray<KinSettingsGroup>,
): KinSettingsPage {
  // A hub's own address (`workspace`, `activity`) opens its first tab this person may open.
  if (isKinSettingsHub(raw) && !KIN_SETTINGS_PAGES.some((one) => one === raw)) {
    const first = groups.flatMap((group) => group.hubs).find((hub) => hub.id === raw)?.pages[0];
    return first ?? "profile";
  }
  const page = KIN_SETTINGS_PAGES.find((one) => one === raw);
  return page !== undefined && groups.some((group) => group.pages.includes(page))
    ? page
    : "profile";
}

/** Where an old app Settings address for a Kin page now lives in Kin's Settings. */
export const KIN_SETTINGS_MOVED: Readonly<Record<string, KinSettingsPage>> = {
  company: "company",
  "check-ins": "check-ins",
  "kin-connections": "connections",
  approvals: "profile",
  deals: "deals",
  sections: "sections",
};
