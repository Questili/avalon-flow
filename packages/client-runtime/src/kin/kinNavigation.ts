/**
 * Kin's navigation, one model for web and phone: the five destinations, and what Settings (the
 * gear on Chats) holds for each person.
 */

import { msg } from "gt-i18n";

import { KIN_RULES_COPY } from "./kinRules.ts";

export type KinDestination = "chats" | "tasks" | "money" | "clients" | "files";

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export interface KinPlacesRefused {
  readonly money: boolean;
  readonly clients: boolean;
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

export type KinSettingsPage =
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

const KIN_SETTINGS_PAGES: ReadonlyArray<KinSettingsPage> = [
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

export const KIN_SETTINGS_PAGE_TITLES: Readonly<Record<KinSettingsPage, string>> = {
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
  rules: KIN_RULES_COPY.title,
  company: "Company details",
  host: "Avalon Flow's computer",
  guides: msg("Help & guides"),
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
  agents: ["agents", "check-ins", "memory"],
  workspace: ["company", "rules", "sections", "deals"],
  connections: ["connections"],
  activity: ["host"],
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
 * says whether this surface has Kin notifications to set; `rules` whether they may change the
 * standing rules.
 */
export function kinSettingsGroups(input: {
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
}): ReadonlyArray<KinSettingsGroup> {
  const you = kinSettingsGroup("you", [
    "profile",
    "appearance",
    ...(input.notifications ? (["notifications"] as const) : []),
  ]);
  // A teammate's Connections holds only their own mailbox.
  if (!input.ownerLevel)
    return [
      you,
      kinSettingsGroup("company", [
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
    kinSettingsGroup("company", [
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
  | "mailRules"
  | "host"
  | "mailbox"
  | "stop";

/**
 * The phone's Settings rows above its briefs (You) and below them (Company). A teammate has You,
 * their own mail rules (shown only to a mailbox holder) and the pages of what an owner handed them,
 * gated as `kinSettingsGroups` gates them on web. Set-up pages live on the computer.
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

export type KinSettingsSection = "account" | "teamAgents" | "workspace";

export const KIN_SETTINGS_SECTIONS: ReadonlyArray<KinSettingsSection> = [
  "account",
  "teamAgents",
  "workspace",
];

export const KIN_SETTINGS_SECTION_TITLES: Readonly<Record<KinSettingsSection, string>> = {
  account: msg("Account"),
  teamAgents: msg("Team & Agents"),
  workspace: msg("Workspace"),
};

const KIN_PHONE_ROW_SECTION: Readonly<Record<KinPhoneSettingsRow, KinSettingsSection>> = {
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
export function kinSettingsMenuEntries(
  groups: ReadonlyArray<KinSettingsGroup>,
): ReadonlyArray<KinSettingsMenuEntry> {
  const shown = new Set(groups.flatMap((group) => group.pages));
  return KIN_SETTINGS_MENU_SPEC.flatMap((entry) => {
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
export const KIN_NOTIFICATIONS_OPENS = "Allow alerts or change them in your phone’s settings.";

/** A Settings address this person may open, a page or a hub; anything else lands on their profile. */
export function kinSettingsPageOf(
  raw: string | undefined,
  groups: ReadonlyArray<KinSettingsGroup>,
): KinSettingsPage {
  if (raw === "guides") return "guides";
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
