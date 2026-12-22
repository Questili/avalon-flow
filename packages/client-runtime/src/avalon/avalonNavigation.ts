/**
 * Avalon's navigation, one model for web and phone: the five destinations, and what Settings (the
 * gear on Chats) holds for each person.
 */

import {
  avalonPrimarySpace,
  type AvalonShell,
  type AvalonSpaceBar,
  type AvalonSpaceListResult,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { avalonSectionName, avalonSectionOn } from "./avalonShell.ts";
import { AVALON_RULES_COPY } from "./avalonRules.ts";

export type AvalonDestination = "chats" | "tasks" | "money" | "clients" | "files";

export { avalonPrimarySpace };

type ListedSpace = (typeof AvalonSpaceListResult.Type.spaces)[number];
export type AvalonNavigationSpace = Pick<
  ListedSpace,
  "id" | "name" | "shared" | "archived" | "customized"
> &
  Partial<Pick<ListedSpace, "mine">>;

export function avalonPrimaryLayout(
  spaces: readonly AvalonNavigationSpace[],
  destination: AvalonDestination,
  seesClients = true,
) {
  if (!avalonPrimarySpace(destination)) return null;
  if (destination === "clients" && !seesClients) return null;
  const space = spaces.find((item) => item.id === destination && !item.archived);
  if (!space) return null;
  return { name: space.name, customized: space.customized === true || space.mine === true };
}

const AVALON_DESTINATION_NAMES: Readonly<Record<AvalonDestination, string>> = {
  chats: "Chats",
  tasks: "Tasks",
  money: "Money",
  clients: "Clients",
  files: "Files",
};

/** A destination's name as this company says it: Clients renamed reads "Patients". */
export const avalonDestinationName = (
  destination: AvalonDestination,
  shell: AvalonShell | null | undefined,
): string =>
  destination === "clients"
    ? avalonSectionName(shell, "clients")
    : AVALON_DESTINATION_NAMES[destination];

/** A newer Spaces answer can drop a place before the old destinations refresh. Hosts
 * without primary Spaces keep their place links; a lead can still open Projects in Clients' slot. */
export function avalonSpaceDestinations(
  destinations: readonly AvalonDestination[],
  directory: {
    readonly spaces: readonly AvalonNavigationSpace[];
    readonly bar?: AvalonSpaceBar | undefined;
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
      (place === "clients" && avalonPlaceSpace(spaces, place, seesClients) !== null),
  );
}

/** A lead without general client access opens Projects in the Clients position. */
export function avalonPlaceSpace(
  spaces: ReadonlyArray<AvalonNavigationSpace>,
  destination: AvalonDestination,
  seesClients: boolean,
): { readonly space: string; readonly name: string | null } | null {
  const projects = spaces.find((space) => space.id === "projects" && !space.archived);
  if (destination === "clients" && !seesClients && projects !== undefined)
    return { space: projects.id, name: projects.name };
  const layout = avalonPrimaryLayout(spaces, destination, seesClients);
  if (layout === null) return null;
  return { space: destination, name: layout.customized ? layout.name : null };
}

/**
 * Whether a Space this viewer has gets no row of its own in the nav or the palette: Projects
 * while it stands in Clients' place, and Prospects for anyone without every client, as on the
 * phone. A layout is a preference, never a grant.
 */
export function avalonSpaceFolded(
  space: AvalonNavigationSpace,
  destinations: ReadonlyArray<AvalonDestination>,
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
export function avalonSpaceName(
  space: AvalonNavigationSpace,
  shell: AvalonShell | null | undefined,
) {
  const place = avalonPrimarySpace(space.id);
  return place === null || space.customized === true || space.mine === true
    ? space.name
    : avalonDestinationName(place, shell);
}

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export interface AvalonPlacesRefused {
  readonly money: boolean;
  readonly clients: boolean;
}

/**
 * Chats, then Tasks when the viewer may read Work, then each place the host hasn't refused: every
 * one for the owner or a co-owner, for anyone else the ones the host says they reach, none until
 * it has. A place whose section the company turned off is gone for everyone. Files is everyone's
 * who reads Work. A destination the viewer can't open is absent, never disabled.
 */
export function avalonDestinations(input: {
  readonly work: boolean;
  readonly ownerLevel: boolean;
  readonly refused: AvalonPlacesRefused;
  readonly reaches: AvalonPlacesRefused | null;
  readonly shell?: AvalonShell | null | undefined;
}): ReadonlyArray<AvalonDestination> {
  if (!input.work) return ["chats"];
  const shown = (place: keyof AvalonPlacesRefused) =>
    avalonSectionOn(input.shell, place) &&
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
export function avalonDockShown<Tab extends string = AvalonDestination>(input: {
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
export function avalonDockSelection<Tab extends string = AvalonDestination>(input: {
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
export const avalonDockBack = <Tab extends string>(shown: Tab | "chats"): "chats" | null =>
  shown === "chats" ? null : "chats";

/**
 * The web's rule for the place in its address, where the phone has `avalonDockSelection`: it never
 * navigates. The page follows the host both ways where it is: its content while the place is this
 * person's, its refusal once the host has said it isn't, its own loading until the host has said.
 */
export function avalonPlaceInPlace(input: {
  readonly held: AvalonDestination;
  readonly tabs: ReadonlyArray<AvalonDestination>;
  readonly known: boolean;
}): "shown" | "refused" | "pending" {
  if (input.tabs.includes(input.held)) return "shown";
  return input.known ? "refused" : "pending";
}

export type AvalonSettingsPage =
  | "profile"
  | "notifications"
  | "appearance"
  | "team"
  | "agents"
  | "check-ins"
  | "connections"
  | "sections"
  | "deals"
  | "memory"
  | "rules"
  | "company"
  | "host"
  | "guides";

const AVALON_SETTINGS_PAGES: ReadonlyArray<AvalonSettingsPage> = [
  "profile",
  "notifications",
  "appearance",
  "team",
  "agents",
  "check-ins",
  "connections",
  "sections",
  "deals",
  "memory",
  "rules",
  "company",
  "host",
  "guides",
];

export const AVALON_SETTINGS_PAGE_TITLES: Readonly<Record<AvalonSettingsPage, string>> = {
  profile: "Profile",
  notifications: "Notifications",
  appearance: "Appearance",
  team: "Team",
  agents: "Agents",
  "check-ins": "Check-ins",
  connections: "Connections",
  sections: "Spaces",
  deals: "Prospects",
  memory: "Memory",
  rules: AVALON_RULES_COPY.title,
  company: "Company details",
  host: "Avalon Flow's computer",
  guides: msg("Help & guides"),
};

/**
 * The seven pages Settings lists. Each holds one or more of the pages above as its tabs, so every
 * older address (`?settings=memory`) still opens, now as a tab of the page that holds it.
 */
export type AvalonSettingsHub =
  | "profile"
  | "notifications"
  | "team"
  | "agents"
  | "workspace"
  | "connections"
  | "activity";

const AVALON_SETTINGS_HUB_PAGES: Readonly<
  Record<AvalonSettingsHub, ReadonlyArray<AvalonSettingsPage>>
> = {
  profile: ["profile", "appearance"],
  notifications: ["notifications"],
  team: ["team"],
  agents: ["agents", "check-ins", "memory"],
  workspace: ["company", "rules", "sections", "deals"],
  connections: ["connections"],
  activity: ["host"],
};

const AVALON_SETTINGS_HUB_TITLES: Readonly<Record<AvalonSettingsHub, string>> = {
  profile: msg("Profile"),
  notifications: msg("Notifications"),
  team: msg("Team"),
  agents: msg("Agents & automation"),
  workspace: msg("Workspace"),
  connections: msg("Connections"),
  activity: msg("Activity & host"),
};

const AVALON_SETTINGS_HUBS = Object.keys(
  AVALON_SETTINGS_HUB_PAGES,
) as ReadonlyArray<AvalonSettingsHub>;

const isAvalonSettingsHub = (raw: string | undefined): raw is AvalonSettingsHub =>
  AVALON_SETTINGS_HUBS.some((hub) => hub === raw);

/** The hub that holds a page. */
export const avalonSettingsHubOf = (page: AvalonSettingsPage): AvalonSettingsHub =>
  AVALON_SETTINGS_HUBS.find((hub) => AVALON_SETTINGS_HUB_PAGES[hub].includes(page)) ?? "profile";

export interface AvalonSettingsHubEntry {
  readonly id: AvalonSettingsHub;
  /** The hub's name, or its one page's name when this person sees only that one. */
  readonly title: string;
  /** Its tabs this person may open, in order; never empty. */
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
}

export type AvalonSettingsGroupId = "you" | "company" | "computer";

const AVALON_SETTINGS_GROUP_TITLES: Readonly<Record<AvalonSettingsGroupId, string>> = {
  you: "You",
  company: "Company",
  computer: "This computer",
};

export interface AvalonSettingsGroup {
  readonly id: AvalonSettingsGroupId;
  readonly title: string;
  /** Avalon's own pages. This computer has none: its rows are the app's own settings. */
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
  /** The same pages, as Settings lists them: each hub once, its pages as tabs. */
  readonly hubs: ReadonlyArray<AvalonSettingsHubEntry>;
}

function avalonSettingsGroup(
  id: AvalonSettingsGroupId,
  shown: ReadonlyArray<AvalonSettingsPage>,
): AvalonSettingsGroup {
  const hubs = AVALON_SETTINGS_HUBS.flatMap((hub): ReadonlyArray<AvalonSettingsHubEntry> => {
    const pages = AVALON_SETTINGS_HUB_PAGES[hub].filter((page) => shown.includes(page));
    const [only] = pages;
    if (only === undefined) return [];
    const title =
      pages.length === 1 && only !== hub
        ? AVALON_SETTINGS_PAGE_TITLES[only]
        : AVALON_SETTINGS_HUB_TITLES[hub];
    return [{ id: hub, title, pages }];
  });
  return {
    id,
    title: AVALON_SETTINGS_GROUP_TITLES[id],
    pages: hubs.flatMap((hub) => hub.pages),
    hubs,
  };
}

/**
 * What Settings holds for this person. Everyone has You and their permitted Company pages. This
 * computer (the app's own settings) shows only where the session can open them. `notifications`
 * says whether this surface has Avalon notifications to set; `rules` whether they may change the
 * standing rules.
 */
export function avalonSettingsGroups(input: {
  readonly ownerLevel: boolean;
  readonly computer: boolean;
  readonly notifications: boolean;
  readonly company?: boolean;
  /** The company's deal stages: the owner level changes them, a teammate with Clients on reads. */
  readonly deals?: boolean;
  readonly agents?: boolean;
  readonly rules?: boolean;
  /** The owner level, or a teammate handed `people`: `inviteCreate.permissionAtom`. */
  readonly team?: boolean;
}): ReadonlyArray<AvalonSettingsGroup> {
  const you = avalonSettingsGroup("you", [
    "profile",
    "appearance",
    ...(input.notifications ? (["notifications"] as const) : []),
  ]);
  // A teammate's Connections holds only their own mailbox.
  if (!input.ownerLevel)
    return [
      you,
      avalonSettingsGroup("company", [
        ...(input.team === true ? (["team"] as const) : []),
        ...(input.company === true ? (["company", "host"] as const) : []),
        ...(input.agents === true ? (["agents", "check-ins"] as const) : []),
        ...(input.rules === true ? (["rules"] as const) : []),
        ...(input.deals === true ? (["deals"] as const) : []),
        "connections",
      ]),
    ];
  return [
    you,
    avalonSettingsGroup("company", [
      "team",
      "agents",
      "check-ins",
      ...(input.rules === true ? (["rules"] as const) : []),
      "memory",
      "company",
      "sections",
      "deals",
      "connections",
      "host",
    ]),
    ...(input.computer
      ? [
          {
            id: "computer" as const,
            title: AVALON_SETTINGS_GROUP_TITLES.computer,
            pages: [],
            hubs: [],
          },
        ]
      : []),
  ];
}

/** A row on the phone's Settings, which keeps what is used in the day; web keeps every page. */
export type AvalonPhoneSettingsRow =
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
  | "mailRules"
  | "host"
  | "mailbox"
  | "stop";

/**
 * The phone's Settings rows above its briefs (You) and below them (Company). A teammate has You,
 * their own mail rules (shown only to a mailbox holder) and the pages of what an owner handed them,
 * gated as `avalonSettingsGroups` gates them on web. Set-up pages live on the computer.
 */
export function avalonPhoneSettingsRows(input: {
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
  readonly you: ReadonlyArray<AvalonPhoneSettingsRow>;
  readonly company: ReadonlyArray<AvalonPhoneSettingsRow>;
} {
  return {
    you: ["profile", "notifications", "appearance"],
    company: input.ownerLevel
      ? [
          "team",
          "agents",
          ...(input.aiAccounts === true ? (["aiAccounts"] as const) : []),
          "memory",
          "company",
          ...(input.rules === true ? (["rules"] as const) : []),
          "mailbox",
          "host",
          "stop",
        ]
      : [
          ...(input.team === true ? (["team"] as const) : []),
          ...(input.agents === true ? (["agents"] as const) : []),
          ...(input.company === true ? (["company"] as const) : []),
          ...(input.rules === true ? (["rules"] as const) : []),
          "mailbox",
          ...(input.company === true ? (["host", "stop"] as const) : []),
        ],
  };
}

// Settings in three groups, on web and phone alike, with rarer controls folded under Advanced.
// The pages, hubs and rows above keep their addresses; these only say which group lists each.

export type AvalonSettingsSection = "account" | "teamAgents" | "workspace";

export const AVALON_SETTINGS_SECTIONS: ReadonlyArray<AvalonSettingsSection> = [
  "account",
  "teamAgents",
  "workspace",
];

export const AVALON_SETTINGS_SECTION_TITLES: Readonly<Record<AvalonSettingsSection, string>> = {
  account: msg("Account"),
  teamAgents: msg("Team & Agents"),
  workspace: msg("Workspace"),
};

const AVALON_SETTINGS_HUB_SECTION: Readonly<Record<AvalonSettingsHub, AvalonSettingsSection>> = {
  profile: "account",
  notifications: "account",
  team: "teamAgents",
  agents: "teamAgents",
  workspace: "workspace",
  connections: "workspace",
  activity: "workspace",
};

const AVALON_PHONE_ROW_SECTION: Readonly<Record<AvalonPhoneSettingsRow, AvalonSettingsSection>> = {
  profile: "account",
  notifications: "account",
  appearance: "account",
  team: "teamAgents",
  agents: "teamAgents",
  aiAccounts: "teamAgents",
  memory: "teamAgents",
  company: "workspace",
  rules: "workspace",
  sections: "workspace",
  deals: "workspace",
  mailbox: "workspace",
  mailRules: "workspace",
  host: "workspace",
  stop: "workspace",
};

/** The group that lists a page, so a deep link opens with its group in view. */
export const avalonSettingsSectionOf = (page: AvalonSettingsPage): AvalonSettingsSection =>
  AVALON_SETTINGS_HUB_SECTION[avalonSettingsHubOf(page)];

export interface AvalonSettingsSectionEntry<Item> {
  readonly id: AvalonSettingsSection;
  readonly title: string;
  /** Never empty: a group with nothing this person may open isn't listed. */
  readonly items: ReadonlyArray<Item>;
}

function avalonSections<Item>(
  items: ReadonlyArray<Item>,
  sectionOf: (item: Item) => AvalonSettingsSection,
): ReadonlyArray<AvalonSettingsSectionEntry<Item>> {
  return AVALON_SETTINGS_SECTIONS.flatMap((id) => {
    const held = items.filter((item) => sectionOf(item) === id);
    return held.length === 0
      ? []
      : [{ id, title: AVALON_SETTINGS_SECTION_TITLES[id], items: held }];
  });
}

/**
 * Web's Settings hub in four groups: each hub `avalonSettingsGroups` gives this person, once, under
 * its group. This computer's own settings, where the session may open them, sit under System.
 */
export function avalonSettingsSections(groups: ReadonlyArray<AvalonSettingsGroup>): {
  readonly sections: ReadonlyArray<AvalonSettingsSectionEntry<AvalonSettingsHubEntry>>;
  readonly computer: boolean;
} {
  return {
    sections: avalonSections(
      groups.flatMap((group) => group.hubs),
      (hub) => AVALON_SETTINGS_HUB_SECTION[hub.id],
    ),
    computer: groups.some((group) => group.id === "computer"),
  };
}

export type AvalonSettingsMenuId =
  | "profile"
  | "team"
  | "rules"
  | "workspace"
  | "connections"
  | "activity";

export interface AvalonSettingsMenuEntry {
  readonly id: AvalonSettingsMenuId;
  readonly section: AvalonSettingsSection;
  readonly title: string;
  /** The pages this person may open, in order; never empty, at most 3 tabs. */
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
  /** True when only one page is shown and it is not this entry's own namesake. */
  readonly singleOther: boolean;
}

const AVALON_SETTINGS_MENU_SPEC: ReadonlyArray<{
  readonly id: AvalonSettingsMenuId;
  readonly section: AvalonSettingsSection;
  readonly title: string;
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
}> = [
  {
    id: "profile",
    section: "account",
    title: msg("Profile"),
    pages: ["profile", "notifications", "appearance"],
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
    title: msg("Memory"),
    pages: ["memory"],
  },
  {
    id: "workspace",
    section: "workspace",
    title: msg("Workspace"),
    pages: ["company", "rules", "sections", "deals"],
  },
  {
    id: "connections",
    section: "workspace",
    title: msg("Connections"),
    pages: ["connections"],
  },
  {
    id: "activity",
    section: "workspace",
    title: msg("Activity & host"),
    pages: ["host"],
  },
];

/**
 * Web's Settings menu: four groups, at most six entries, at most three tabs in one. Every page
 * keeps its own address; an entry lists only the pages this person may open, and an entry left
 * with one non-namesake page goes by that page's name.
 */
export function avalonSettingsMenuEntries(
  groups: ReadonlyArray<AvalonSettingsGroup>,
): ReadonlyArray<AvalonSettingsMenuEntry> {
  const shown = new Set(groups.flatMap((group) => group.pages));
  return AVALON_SETTINGS_MENU_SPEC.flatMap((entry) => {
    // Owners manage Prospects inside Spaces; teammates with only Prospects keep it directly reachable.
    const pages = entry.pages.filter(
      (page) => shown.has(page) && !(page === "deals" && shown.has("sections")),
    );
    const [only] = pages;
    if (only === undefined) return [];
    const singleOther = pages.length === 1 && only !== entry.id;
    return [
      {
        id: entry.id,
        section: entry.section,
        pages,
        singleOther,
        title: singleOther ? AVALON_SETTINGS_PAGE_TITLES[only] : entry.title,
      },
    ];
  });
}

/** The phone's Settings rows (`avalonPhoneSettingsRows`) in the same four groups. */
export function avalonPhoneSettingsSections(
  rows: ReturnType<typeof avalonPhoneSettingsRows>,
): ReadonlyArray<AvalonSettingsSectionEntry<AvalonPhoneSettingsRow>> {
  return avalonSections([...rows.you, ...rows.company], (row) => AVALON_PHONE_ROW_SECTION[row]);
}

/** Where the phone says what moved off it, written once so web and phone can both show it. */
export const AVALON_SET_UP_ON_COMPUTER = {
  line: msg(
    "Company details, brand and templates, the daily limit, and an agent's character and model are set up in Avalon Flow on your computer.",
  ),
  agents: msg(
    "The model new agents start on, and agents on other providers, are set up in Avalon Flow on your computer.",
  ),
  checkInAdd:
    "New check-ins, what one is for, and removing one are set up in Avalon Flow on your computer.",
  githubApp: "The GitHub App is created in Avalon Flow on your computer.",
} as const;

/** The first tap can request permission instead of opening system settings. */
export const AVALON_NOTIFICATIONS_OPENS = "Allow alerts or change them in your phone’s settings.";

/** A Settings address this person may open, a page or a hub; anything else lands on their profile. */
export function avalonSettingsPageOf(
  raw: string | undefined,
  groups: ReadonlyArray<AvalonSettingsGroup>,
): AvalonSettingsPage {
  if (raw === "guides") return "guides";
  // A hub's own address (`workspace`, `activity`) opens its first tab this person may open.
  if (isAvalonSettingsHub(raw) && !AVALON_SETTINGS_PAGES.some((one) => one === raw)) {
    const first = groups.flatMap((group) => group.hubs).find((hub) => hub.id === raw)?.pages[0];
    return first ?? "profile";
  }
  const page = AVALON_SETTINGS_PAGES.find((one) => one === raw);
  return page !== undefined && groups.some((group) => group.pages.includes(page))
    ? page
    : "profile";
}

/** Where an old app Settings address for an Avalon page now lives in Avalon's Settings. */
export const AVALON_SETTINGS_MOVED: Readonly<Record<string, AvalonSettingsPage>> = {
  company: "company",
  "check-ins": "check-ins",
  "avalon-connections": "connections",
  approvals: "profile",
  deals: "deals",
  sections: "sections",
};
