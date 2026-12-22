import {
  AVALON_SETTINGS_PAGE_TITLES,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";

import { AVALON_BANK_SENDERS } from "@t3tools/client-runtime/avalon/avalonBankSenders";
import { AVALON_BILL_SENDERS } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { AVALON_CHATS_SETTLE } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { AVALON_MAIL_RULES } from "@t3tools/client-runtime/avalon/avalonMailRules";
import { AVALON_MESSAGE_ALERTS } from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import { AVALON_CHAT_OPENS_IN } from "./avalonChatOpensInCopy";
import { msg } from "gt-react";
import {
  Building2Icon,
  CalendarCheckIcon,
  CircleUserIcon,
  LayoutListIcon,
  PlugIcon,
  TrendingUpIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import type {
  SettingsSearchItem,
  SettingsSearchScope,
} from "../components/settings/settingsSearch";

/** Avalon's own pages in the app's Settings; while a host runs Avalon, each opens Avalon's Settings. */
export type AvalonSettingsPath =
  | "/settings/company"
  | "/settings/check-ins"
  | "/settings/deals"
  | "/settings/sections"
  | "/settings/avalon-connections"
  | "/settings/avalon-profile";

export const AVALON_SETTINGS_SECTION_LABELS: Readonly<Record<AvalonSettingsPath, string>> = {
  "/settings/company": msg("Company details"),
  "/settings/check-ins": msg("Check-ins"),
  "/settings/deals": msg("Prospects"),
  "/settings/sections": msg("Spaces"),
  "/settings/avalon-connections": msg("Connections"),
  "/settings/avalon-profile": msg("Profile"),
};

export const AVALON_SETTINGS_SECTION_ICONS: Readonly<
  Record<AvalonSettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/company": Building2Icon,
  "/settings/check-ins": CalendarCheckIcon,
  "/settings/deals": TrendingUpIcon,
  "/settings/sections": LayoutListIcon,
  "/settings/avalon-connections": PlugIcon,
  "/settings/avalon-profile": CircleUserIcon,
};

export const AVALON_SETTINGS_CATEGORY_SCOPES: Readonly<
  Record<AvalonSettingsPath, SettingsSearchScope | null>
> = {
  "/settings/company": null,
  "/settings/check-ins": null,
  "/settings/deals": null,
  "/settings/sections": null,
  "/settings/avalon-connections": null,
  "/settings/avalon-profile": null,
};

/**
 * Avalon's own Profile settings, found from the app's settings search; the address opens Avalon's
 * Settings on Profile at the one found. Devices are left out: the owner's are the app's own
 * pairings, and a teammate's session has no app settings to search.
 */
export const AVALON_PROFILE_SETTINGS_SEARCH_ITEMS = [
  {
    id: "avalon-quiet-hours",
    title: "Quiet hours",
    to: "/settings/avalon-profile",
    searchTerms: ["avalon quiet night silence alerts notifications do not disturb sleep"],
  },
  {
    id: "avalon-working-hours",
    title: "Working hours",
    to: "/settings/avalon-profile",
    searchTerms: ["avalon hours work day schedule available time zone"],
  },
  {
    id: "avalon-away",
    title: "Away",
    to: "/settings/avalon-profile",
    searchTerms: ["avalon away holiday leave vacation out of office back"],
  },
  {
    id: "avalon-github-username",
    title: "GitHub username",
    to: "/settings/avalon-profile",
    searchTerms: ["avalon github username login pull requests review"],
  },
  {
    id: "avalon-coding-agent-keys",
    title: msg("Coding agent keys"),
    to: "/settings/avalon-profile",
    searchTerms: [
      "avalon mcp keys server coding agent token key ai app claude chatgpt cursor cli terminal harness external",
    ],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

/** Avalon's settings as the app's settings search finds them. */
export const AVALON_SETTINGS_SEARCH_ITEMS = [
  {
    id: "company-details",
    title: "Company details",
    to: "/settings/company",
    searchTerms: ["avalon legal name address gstin pan tax bank account ifsc upi invoice"],
  },
  {
    id: "avalon-bank-senders",
    title: AVALON_BANK_SENDERS.title,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon bank alert address sender email mail transactions account"],
  },
  {
    id: "avalon-bill-senders",
    title: AVALON_BILL_SENDERS.title,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon billing sender bills email mail address subscription expenses approve"],
  },
  {
    id: "avalon-connections",
    title: "Connections",
    to: "/settings/avalon-connections",
    searchTerms: ["avalon connected services tools posthog github key agents read"],
  },
  {
    id: "avalon-mail-rules",
    title: AVALON_MAIL_RULES.allTitle,
    to: "/settings/avalon-connections",
    searchTerms: [
      "avalon mail rules email inbox mailbox when arrives lead automation monthly limit",
    ],
  },
  {
    id: "avalon-time-zone",
    title: "Time zone",
    to: "/settings/company",
    searchTerms: ["avalon timezone zone check-ins due dates hours clock"],
  },
  {
    id: "avalon-agents",
    title: "Agents",
    to: "/settings/company",
    searchTerms: ["avalon agents model character personality pause retire new agents default"],
  },
  {
    id: "avalon-who-can-message",
    title: "Who can message",
    to: "/settings/company",
    searchTerms: [
      "avalon restrict restricted restriction message messaging who can message lift block",
    ],
  },
  {
    id: "avalon-daily-limit",
    title: "Daily limit",
    to: "/settings/company",
    searchTerms: ["avalon budget agents usage spend limit"],
  },
  {
    id: "avalon-stop",
    title: "Stop all agents",
    to: "/settings/company",
    searchTerms: ["avalon stop pause resume halt emergency all agents switch"],
  },
  {
    id: "avalon-check-ins",
    title: "Check-ins",
    to: "/settings/check-ins",
    // Its old names, so a search for one lands here.
    searchTerms: ["brief briefs", "avalon schedule morning afternoon weekly routine time run now"],
  },
  {
    // The check-ins that come to you, on Profile; once called briefs.
    id: "avalon-my-check-ins",
    title: msg("Your check-ins"),
    to: "/settings/avalon-profile",
    searchTerms: [
      "brief briefs",
      "avalon my own morning evening summary routine schedule time days",
    ],
  },
  ...AVALON_PROFILE_SETTINGS_SEARCH_ITEMS,
  {
    id: "avalon-notifications",
    // Avalon's message alerts are the same setting as T3's thread notifications, under that anchor.
    targetId: "thread-notifications",
    title: AVALON_MESSAGE_ALERTS.title,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon message alerts notifications sound desktop browser"],
  },
  {
    id: "avalon-settle-read-chats",
    title: AVALON_CHATS_SETTLE.label,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon chats settle read hide auto hours right away"],
  },
  {
    id: "avalon-chat-opens-in",
    title: AVALON_CHAT_OPENS_IN.label,
    to: "/settings/avalon-profile",
    searchTerms: [
      "avalon open details record file task client project spaces side panel main view beside chat full page where",
    ],
  },
  {
    id: "avalon-deals",
    title: "Pipeline stages",
    to: "/settings/deals",
    searchTerms: ["avalon prospects deals stages pipeline stages won lost sales quiet prospect"],
  },
  {
    id: "avalon-sections",
    title: "Spaces",
    to: "/settings/sections",
    searchTerms: [
      "avalon sections spaces turn off on clients projects money invoices quotes prospects deals rename call patients donors",
    ],
  },
  // Pages the app's Settings never had: each is found by name and opens in Avalon's Settings.
  {
    id: "avalon-memory",
    title: AVALON_SETTINGS_PAGE_TITLES.memory,
    to: "/settings/company",
    searchTerms: ["avalon memory memories remember agents know learned forget share"],
  },
  {
    id: "avalon-rules",
    title: AVALON_SETTINGS_PAGE_TITLES.rules,
    to: "/settings/company",
    searchTerms: ["avalon standing rules rulebook instructions policy always never agents follow"],
  },
  {
    id: "avalon-host",
    title: AVALON_SETTINGS_PAGE_TITLES.host,
    to: "/settings/company",
    searchTerms: ["avalon host computer server machine backup update version runs"],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

import { AVALON_CODING_SETTINGS, avalonSettingHidden } from "./avalonNoCode";
import { avalonSettingsPageHolding, avalonSettingsRowHolding } from "./avalonSettingsHolding";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export { avalonSettingsPageHolding };

const AVALON_SETTINGS_PATH_PAGES: Readonly<Record<AvalonSettingsPath, AvalonSettingsPage>> = {
  "/settings/company": "company",
  "/settings/check-ins": "check-ins",
  "/settings/deals": "deals",
  "/settings/sections": "sections",
  "/settings/avalon-connections": "connections",
  "/settings/avalon-profile": "profile",
};

const AVALON_SETTINGS_FOUND: ReadonlyMap<
  string,
  { readonly page: AvalonSettingsPage; readonly target: string | undefined }
> = new Map(
  AVALON_SETTINGS_SEARCH_ITEMS.map((item) => {
    const target = "targetId" in item ? item.targetId : item.id;
    return [
      item.id,
      {
        page: avalonSettingsPageHolding(AVALON_SETTINGS_PATH_PAGES[item.to], target),
        target: avalonSettingsRowHolding(target),
      },
    ];
  }),
);

/**
 * Where Avalon's Settings holds the setting a search found by its id: the page, and the row it lands
 * on, if it has one. Null for a setting that isn't Avalon's.
 */
export const avalonSettingFound = (id: string) => AVALON_SETTINGS_FOUND.get(id) ?? null;

const AVALON_SEARCH_IDS: ReadonlySet<string> = new Set(
  AVALON_SETTINGS_SEARCH_ITEMS.map((item) => item.id),
);

/**
 * What the app's settings search leaves out for Avalon: Avalon's own settings without a host running
 * Avalon, Deal stages while Deals is off, in the Avalon web app the coding settings, and over Avalon the
 * coding pages the sidebar leaves out (`codingPagesHidden`).
 */
export const avalonSettingsSearchHidden =
  (
    avalon: {
      readonly host: boolean;
      readonly dealsOn: boolean;
      readonly codingPagesHidden?: boolean;
    },
    avalonOnly = AVALON_WEB_ONLY,
  ) =>
  (item: SettingsSearchItem): boolean =>
    (AVALON_SEARCH_IDS.has(item.id) && !avalon.host) ||
    (item.id === "avalon-deals" && !avalon.dealsOn) ||
    (avalonOnly && (AVALON_CODING_SETTINGS.has(item.to) || avalonSettingHidden(item.id, true))) ||
    (avalon.codingPagesHidden === true && AVALON_CODING_SETTINGS.has(item.to));
