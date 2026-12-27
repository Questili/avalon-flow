/**
 * Avalon's navigation, one model for web and phone: the phone's tabs, and what Settings (the
 * gear on every tab) holds for each person.
 */

import { msg, type Msg } from "gt-i18n";

import { AVALON_RULES_COPY } from "./avalonRules.ts";

/** Places the host has answered it won't show this viewer, which a grant can't tell apart. */
export interface AvalonPlacesRefused {
  readonly money: boolean;
  readonly clients: boolean;
}

/**
 * The tab to show for the one the person is in, or the first when they are in none yet. Only the
 * host taking that place away moves them (`leave`, for good); a place not known yet shows the
 * first meanwhile and comes back, and a place appearing never opens itself.
 */
export function avalonDockSelection<Tab extends string>(input: {
  readonly held: Tab | null;
  readonly tabs: ReadonlyArray<Tab>;
  readonly known: boolean;
}): { readonly shown: Tab | "chats"; readonly leave: boolean } {
  if (input.held !== null && input.tabs.includes(input.held)) {
    return { shown: input.held, leave: false };
  }
  return { shown: input.tabs[0] ?? "chats", leave: input.known && input.held !== null };
}

/** Where system Back goes from a tab: to the first one, and only from there out of the app (null). */
export const avalonDockBack = <Tab extends string>(
  shown: Tab,
  tabs: ReadonlyArray<Tab>,
): Tab | null => (tabs[0] === undefined || shown === tabs[0] ? null : tabs[0]);

export type AvalonSettingsPage =
  | "profile"
  | "devices"
  | "notifications"
  | "appearance"
  | "company"
  | "team"
  | "connections"
  | "agents"
  | "rules"
  | "memory"
  | "host"
  | "guides"
  | "providers"
  | "access"
  | "maintenance"
  | "about"
  | "usage";

/** The names of the pages that open inside Maintenance and About. */
export const AVALON_SETTINGS_SUBPAGE_TITLES = {
  diagnostics: msg("Diagnostics"),
  licenses: msg("Open source licenses"),
} as const;

export const AVALON_SETTINGS_PAGE_TITLES: Readonly<Record<AvalonSettingsPage, string>> = {
  profile: msg("Profile"),
  devices: msg("Devices & sign-in"),
  notifications: msg("Alerts & check-ins"),
  appearance: msg("Appearance & chats"),
  company: msg("Company details"),
  team: msg("Team"),
  connections: msg("Connections"),
  agents: msg("Agents"),
  rules: AVALON_RULES_COPY.title,
  memory: msg("Memory"),
  host: msg("Avalon Flow's computer"),
  guides: msg("Help & guides"),
  providers: msg("AI accounts"),
  access: msg("Sharing & access"),
  maintenance: msg("Maintenance"),
  about: msg("About"),
  usage: msg("Usage"),
};

export type AvalonSettingsGroupId = "you" | "company" | "agents" | "system" | "computer";

export interface AvalonSettingsGroup {
  readonly id: AvalonSettingsGroupId;
  readonly title: string | Msg;
  /** The pages this person may open, in order; never empty. */
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
}

/** Web's Settings menu: one entry per page, so nothing sits behind another page's tabs. */
const AVALON_SETTINGS_MENU: ReadonlyArray<AvalonSettingsGroup> = [
  { id: "you", title: msg("You"), pages: ["profile", "devices", "notifications", "appearance"] },
  { id: "company", title: msg("Company"), pages: ["company", "team", "connections"] },
  { id: "agents", title: msg("Agents"), pages: ["agents", "rules", "memory"] },
  {
    id: "system",
    title: msg({ context: "settings menu group" })`System`,
    pages: ["host", "guides"],
  },
  {
    id: "computer",
    title: msg("This computer"),
    pages: ["providers", "access", "maintenance", "about", "usage"],
  },
];

/**
 * What web's Settings menu lists for this person: the owner level's pages, and for a teammate their
 * own pages with those of what an owner handed them. An entry keeps its name whoever reads it.
 */
export function avalonSettingsGroups(input: {
  readonly ownerLevel: boolean;
  /** `companyRead.permissionAtom`: the company's details and its computer. */
  readonly company?: boolean;
  /** `leadCreate.permissionAtom`. */
  readonly agents?: boolean;
  /** `memorySaveRules.permissionAtom`. */
  readonly rules?: boolean;
  /** `inviteCreate.permissionAtom`. */
  readonly team?: boolean;
  /** A session that reaches the app around Avalon Flow; a co-owner's or a teammate's holds only chats. */
  readonly computer?: boolean;
}): ReadonlyArray<AvalonSettingsGroup> {
  const { ownerLevel } = input;
  const computer = input.computer === true;
  const held: Readonly<Record<AvalonSettingsPage, boolean>> = {
    profile: true,
    devices: true,
    notifications: true,
    appearance: true,
    company: ownerLevel || input.company === true,
    team: ownerLevel || input.team === true,
    // A teammate's Connections holds only their own mailbox and services.
    connections: true,
    agents: ownerLevel || input.agents === true,
    rules: input.rules === true,
    memory: ownerLevel,
    host: ownerLevel || input.company === true,
    guides: true,
    providers: computer,
    access: computer,
    maintenance: computer,
    about: computer,
    usage: computer,
  };
  return AVALON_SETTINGS_MENU.flatMap((group) => {
    const pages = group.pages.filter((page) => held[page]);
    return pages.length === 0 ? [] : [{ ...group, pages }];
  });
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

// The phone's Settings in three groups; web lists its pages by `avalonSettingsGroups`.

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

/** The phone's Settings rows (`avalonPhoneSettingsRows`) in its three groups. */
export function avalonPhoneSettingsSections(
  rows: ReturnType<typeof avalonPhoneSettingsRows>,
): ReadonlyArray<AvalonSettingsSectionEntry<AvalonPhoneSettingsRow>> {
  return avalonSections([...rows.you, ...rows.company], (row) => AVALON_PHONE_ROW_SECTION[row]);
}

/** Light, dark or the device's own, in the order and words every Appearance page and row uses. */
export const AVALON_APPEARANCE_MODES = [
  { mode: "system", label: msg("System") },
  { mode: "light", label: msg("Light") },
  { mode: "dark", label: msg("Dark") },
] as const;

/** Where the phone says what moved off it, written once so web and phone can both show it. */
export const AVALON_SET_UP_ON_COMPUTER = {
  line: msg(
    "Brand and templates, the daily limit, and an agent's character and model are set up in Avalon Flow on your computer.",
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

/**
 * Older Settings addresses and the pages that now hold what each opened, best first: hubs that were
 * tabs of several pages, and the app's own Settings addresses.
 */
const AVALON_SETTINGS_ALIASES: Readonly<Record<string, ReadonlyArray<AvalonSettingsPage>>> = {
  workspace: ["company", "rules"],
  activity: ["host"],
  "check-ins": ["notifications"],
  "avalon-connections": ["connections"],
  approvals: ["profile"],
};

const isAvalonSettingsPage = (raw: string): raw is AvalonSettingsPage =>
  Object.hasOwn(AVALON_SETTINGS_PAGE_TITLES, raw);

/**
 * The page a Settings address names and whether this person may open it, so a page kept from them
 * says so rather than showing another. An address that names no page is their profile.
 */
export function avalonSettingsAddressed(
  raw: string | undefined,
  groups: ReadonlyArray<AvalonSettingsGroup>,
): { readonly page: AvalonSettingsPage; readonly held: boolean } {
  const holds = (page: AvalonSettingsPage) => groups.some((group) => group.pages.includes(page));
  const named =
    raw === undefined
      ? []
      : isAvalonSettingsPage(raw)
        ? [raw]
        : Object.hasOwn(AVALON_SETTINGS_ALIASES, raw)
          ? AVALON_SETTINGS_ALIASES[raw]!
          : [];
  const page = named.find(holds) ?? named[0] ?? "profile";
  return { page, held: holds(page) };
}
