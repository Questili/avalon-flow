import {
  KIN_SETTINGS_PAGE_TITLES,
  type KinSettingsPage,
} from "@t3tools/client-runtime/kin/kinNavigation";

import { KIN_BANK_SENDERS } from "@t3tools/client-runtime/kin/kinBankSenders";
import { KIN_BILL_SENDERS } from "@t3tools/client-runtime/kin/kinBillSenders";
import { KIN_CHATS_SETTLE } from "@t3tools/client-runtime/kin/kinChatListRows";
import { KIN_CLEAR_UPDATES } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { KIN_MAIL_RULES } from "@t3tools/client-runtime/kin/kinMailRules";
import { KIN_MESSAGE_ALERTS } from "@t3tools/client-runtime/kin/kinMessageAlerts";
import { KIN_CHAT_OPENS_IN } from "./kinChatOpensInCopy";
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

/** Kin's own pages in the app's Settings; while a host runs Kin, each opens Kin's Settings. */
export type KinSettingsPath =
  | "/settings/company"
  | "/settings/check-ins"
  | "/settings/deals"
  | "/settings/sections"
  | "/settings/kin-connections"
  | "/settings/kin-profile";

export const KIN_SETTINGS_SECTION_LABELS: Readonly<Record<KinSettingsPath, string>> = {
  "/settings/company": msg("Company details"),
  "/settings/check-ins": msg("Check-ins"),
  "/settings/deals": msg("Deals"),
  "/settings/sections": msg("Sections"),
  "/settings/kin-connections": msg("Connections"),
  "/settings/kin-profile": msg("Profile"),
};

export const KIN_SETTINGS_SECTION_ICONS: Readonly<
  Record<KinSettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/company": Building2Icon,
  "/settings/check-ins": CalendarCheckIcon,
  "/settings/deals": TrendingUpIcon,
  "/settings/sections": LayoutListIcon,
  "/settings/kin-connections": PlugIcon,
  "/settings/kin-profile": CircleUserIcon,
};

export const KIN_SETTINGS_CATEGORY_SCOPES: Readonly<
  Record<KinSettingsPath, SettingsSearchScope | null>
> = {
  "/settings/company": null,
  "/settings/check-ins": null,
  "/settings/deals": null,
  "/settings/sections": null,
  "/settings/kin-connections": null,
  "/settings/kin-profile": null,
};

/**
 * Kin's own Profile settings, found from the app's settings search; the address opens Kin's
 * Settings on Profile at the one found. Devices are left out: the owner's are the app's own
 * pairings, and a teammate's session has no app settings to search.
 */
export const KIN_PROFILE_SETTINGS_SEARCH_ITEMS = [
  {
    id: "kin-quiet-hours",
    title: "Quiet hours",
    to: "/settings/kin-profile",
    searchTerms: ["kin quiet night silence alerts notifications do not disturb sleep"],
  },
  {
    id: "kin-working-hours",
    title: "Working hours",
    to: "/settings/kin-profile",
    searchTerms: ["kin hours work day schedule available time zone"],
  },
  {
    id: "kin-away",
    title: "Away",
    to: "/settings/kin-profile",
    searchTerms: ["kin away holiday leave vacation out of office back"],
  },
  {
    id: "kin-github-username",
    title: "GitHub username",
    to: "/settings/kin-profile",
    searchTerms: ["kin github username login pull requests review"],
  },
  {
    id: "kin-coding-agent-keys",
    title: msg("Coding agent keys"),
    to: "/settings/kin-profile",
    searchTerms: ["kin coding agent keys mcp token key cli terminal harness external"],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

/** Kin's settings as the app's settings search finds them. */
export const KIN_SETTINGS_SEARCH_ITEMS = [
  {
    id: "company-details",
    title: "Company details",
    to: "/settings/company",
    searchTerms: ["kin legal name address gstin pan tax bank account ifsc upi invoice"],
  },
  {
    id: "kin-bank-senders",
    title: KIN_BANK_SENDERS.title,
    to: "/settings/kin-connections",
    searchTerms: ["kin bank alert address sender email mail transactions account"],
  },
  {
    id: "kin-bill-senders",
    title: KIN_BILL_SENDERS.title,
    to: "/settings/kin-connections",
    searchTerms: ["kin billing sender bills email mail address subscription expenses approve"],
  },
  {
    id: "kin-connections",
    title: "Connections",
    to: "/settings/kin-connections",
    searchTerms: ["kin connected services tools posthog github key agents read"],
  },
  {
    id: "kin-mail-rules",
    title: KIN_MAIL_RULES.allTitle,
    to: "/settings/kin-connections",
    searchTerms: ["kin mail rules email inbox mailbox when arrives lead automation monthly limit"],
  },
  {
    id: "kin-time-zone",
    title: "Time zone",
    to: "/settings/company",
    searchTerms: ["kin timezone zone check-ins due dates hours clock"],
  },
  {
    id: "kin-agents",
    title: "Agents",
    to: "/settings/company",
    searchTerms: ["kin agents model character personality pause retire new agents default"],
  },
  {
    id: "kin-clear-updates",
    title: KIN_CLEAR_UPDATES.row,
    to: "/settings/company",
    searchTerms: ["kin chats progress updates clear hide reply arrives agent working"],
  },
  {
    id: "kin-who-can-message",
    title: "Who can message",
    to: "/settings/company",
    searchTerms: [
      "kin restrict restricted restriction message messaging who can message lift block",
    ],
  },
  {
    id: "kin-daily-limit",
    title: "Daily limit",
    to: "/settings/company",
    searchTerms: ["kin budget agents usage spend limit"],
  },
  {
    id: "kin-stop",
    title: "Stop all agents",
    to: "/settings/company",
    searchTerms: ["kin stop pause resume halt emergency all agents switch"],
  },
  {
    id: "kin-check-ins",
    title: "Check-ins",
    to: "/settings/check-ins",
    // Its old names, so a search for one lands here.
    searchTerms: ["brief briefs", "kin schedule morning afternoon weekly routine time run now"],
  },
  {
    // The check-ins that come to you, on Profile; once called briefs.
    id: "kin-my-check-ins",
    title: msg("Your check-ins"),
    to: "/settings/kin-profile",
    searchTerms: ["brief briefs", "kin my own morning evening summary routine schedule time days"],
  },
  ...KIN_PROFILE_SETTINGS_SEARCH_ITEMS,
  {
    id: "kin-notifications",
    // Kin's message alerts are the same setting as T3's thread notifications, under that anchor.
    targetId: "thread-notifications",
    title: KIN_MESSAGE_ALERTS.title,
    to: "/settings/kin-profile",
    searchTerms: ["kin message alerts notifications sound desktop browser"],
  },
  {
    id: "kin-settle-read-chats",
    title: KIN_CHATS_SETTLE.label,
    to: "/settings/kin-profile",
    searchTerms: ["kin chats settle read hide auto hours right away"],
  },
  {
    id: "kin-chat-opens-in",
    title: KIN_CHAT_OPENS_IN.label,
    to: "/settings/kin-profile",
    searchTerms: [
      "kin open details record file task client project spaces side panel main view beside chat full page where",
    ],
  },
  {
    id: "kin-sections",
    title: "Sections",
    to: "/settings/sections",
    searchTerms: [
      "kin sections turn off on clients projects money invoices quotes deals rename call patients donors",
    ],
  },
  {
    id: "kin-deals",
    title: "Deal stages",
    to: "/settings/deals",
    searchTerms: ["kin deals stages pipeline won lost sales prospect"],
  },
  // Pages the app's Settings never had: each is found by name and opens in Kin's Settings.
  {
    id: "kin-watch-log",
    title: KIN_SETTINGS_PAGE_TITLES.watches,
    to: "/settings/company",
    searchTerms: ["kin watch log watches watching checked monitor history activity"],
  },
  {
    id: "kin-memory",
    title: KIN_SETTINGS_PAGE_TITLES.memory,
    to: "/settings/company",
    searchTerms: ["kin memory memories remember agents know learned forget share"],
  },
  {
    id: "kin-rules",
    title: KIN_SETTINGS_PAGE_TITLES.rules,
    to: "/settings/company",
    searchTerms: ["kin standing rules rulebook instructions policy always never agents follow"],
  },
  {
    id: "kin-host",
    title: KIN_SETTINGS_PAGE_TITLES.host,
    to: "/settings/company",
    searchTerms: ["kin host computer server machine backup update version runs"],
  },
  {
    id: "kin-recommendations",
    title: KIN_SETTINGS_PAGE_TITLES.recommendations,
    to: "/settings/company",
    searchTerms: ["kin recommendations suggestions suggested tips ask again"],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

import { KIN_CODING_SETTINGS, kinSettingHidden } from "./kinNoCode";
import { kinSettingsPageHolding, kinSettingsRowHolding } from "./kinSettingsHolding";
import { KIN_WEB_ONLY } from "./kinWebOnly";

export { kinSettingsPageHolding };

const KIN_SETTINGS_PATH_PAGES: Readonly<Record<KinSettingsPath, KinSettingsPage>> = {
  "/settings/company": "company",
  "/settings/check-ins": "check-ins",
  "/settings/deals": "deals",
  "/settings/sections": "sections",
  "/settings/kin-connections": "connections",
  "/settings/kin-profile": "profile",
};

const KIN_SETTINGS_FOUND: ReadonlyMap<
  string,
  { readonly page: KinSettingsPage; readonly target: string | undefined }
> = new Map(
  KIN_SETTINGS_SEARCH_ITEMS.map((item) => {
    const target = "targetId" in item ? item.targetId : item.id;
    return [
      item.id,
      {
        page: kinSettingsPageHolding(KIN_SETTINGS_PATH_PAGES[item.to], target),
        target: kinSettingsRowHolding(target),
      },
    ];
  }),
);

/**
 * Where Kin's Settings holds the setting a search found by its id: the page, and the row it lands
 * on, if it has one. Null for a setting that isn't Kin's.
 */
export const kinSettingFound = (id: string) => KIN_SETTINGS_FOUND.get(id) ?? null;

const KIN_SEARCH_IDS: ReadonlySet<string> = new Set(
  KIN_SETTINGS_SEARCH_ITEMS.map((item) => item.id),
);

/**
 * What the app's settings search leaves out for Kin: Kin's own settings without a host running
 * Kin, Deal stages while Deals is off, in the Kin web app the coding settings, and over Kin the
 * coding pages the sidebar leaves out until Developer mode (`codingPagesHidden`).
 */
export const kinSettingsSearchHidden =
  (
    kin: {
      readonly host: boolean;
      readonly dealsOn: boolean;
      readonly codingPagesHidden?: boolean;
    },
    kinOnly = KIN_WEB_ONLY,
  ) =>
  (item: SettingsSearchItem): boolean =>
    (KIN_SEARCH_IDS.has(item.id) && !kin.host) ||
    (item.id === "kin-deals" && !kin.dealsOn) ||
    (kinOnly && (KIN_CODING_SETTINGS.has(item.to) || kinSettingHidden(item.id, true))) ||
    (kin.codingPagesHidden === true && KIN_CODING_SETTINGS.has(item.to));
