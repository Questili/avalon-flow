/**
 * Avalon's navigation, one model for web and phone: the phone's tabs, and what Settings (the
 * gear on Chats) holds for each person.
 */

import { msg } from "gt-i18n";

import { AVALON_RULES_COPY } from "./avalonRules.ts";

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export interface AvalonPlacesRefused {
  readonly money: boolean;
  readonly clients: boolean;
}

/**
 * The tab to show for the one the person is in. Only the host taking that place away moves them
 * (`leave`: to Chats, for good); a place not known yet shows Chats meanwhile and comes back, and a
 * place appearing never opens itself.
 */
export function avalonDockSelection<Tab extends string>(input: {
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

export type AvalonSettingsPage =
  | "profile"
  | "notifications"
  | "appearance"
  | "team"
  | "agents"
  | "check-ins"
  | "connections"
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
  workspace: ["company", "rules"],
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
    pages: ["company", "rules"],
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
};
