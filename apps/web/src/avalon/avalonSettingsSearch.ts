import { AVALON_COMPANY_CHANGES } from "@t3tools/client-runtime/avalon/avalonCompanyChanges";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";

import { AVALON_AGENTS_PAGE } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AVALON_BILL_SENDERS } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { AVALON_BRAND } from "@t3tools/client-runtime/avalon/avalonBrand";
import { AVALON_CHATS_SETTLE } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  AVALON_COMPANY_SETTINGS,
  AVALON_COMPANY_TEXT,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import {
  AVALON_CONNECTIONS_COPY,
  AVALON_CONNECTIONS_LIST,
  AVALON_MAIL_COPY,
  AVALON_VISUAL_HOSTS,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_DEVICES_COPY,
  AVALON_OWNER_DEVICE_COPY,
} from "@t3tools/client-runtime/avalon/avalonDevices";
import { AVALON_HOST_COPY } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { AVALON_MAIL_RULES } from "@t3tools/client-runtime/avalon/avalonMailRules";
import { AVALON_MESSAGE_ALERTS } from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import { AVALON_OWN_CONNECTIONS_COPY } from "@t3tools/client-runtime/avalon/avalonOwnConnections";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { AVALON_TEAM_ADD, AVALON_TEAM_PAGE } from "@t3tools/client-runtime/avalon/avalonTeam";
import { AVALON_TEMPLATES } from "@t3tools/client-runtime/avalon/avalonTemplates";
import { AVALON_CHAT_OPENS_IN } from "./avalonChatOpensInCopy";
import { AVALON_WORKDAYS } from "@t3tools/client-runtime/avalon/avalonWorkdays";
import { msg } from "gt-react";
import { Building2Icon, CircleUserIcon, PlugIcon } from "lucide-react";
import type { ComponentType } from "react";

import type {
  SettingsSearchItem,
  SettingsSearchScope,
} from "../components/settings/settingsSearch";

/** Avalon's own pages in the app's Settings; while a host runs Avalon, each opens Avalon's Settings. */
export type AvalonSettingsPath =
  | "/settings/company"
  | "/settings/avalon-connections"
  | "/settings/avalon-profile";

export const AVALON_SETTINGS_SECTION_LABELS: Readonly<Record<AvalonSettingsPath, string>> = {
  "/settings/company": msg("Company details"),
  "/settings/avalon-connections": msg("Connections"),
  "/settings/avalon-profile": msg("Profile"),
};

export const AVALON_SETTINGS_SECTION_ICONS: Readonly<
  Record<AvalonSettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/company": Building2Icon,
  "/settings/avalon-connections": PlugIcon,
  "/settings/avalon-profile": CircleUserIcon,
};

export const AVALON_SETTINGS_CATEGORY_SCOPES: Readonly<
  Record<AvalonSettingsPath, SettingsSearchScope | null>
> = {
  "/settings/company": null,
  "/settings/avalon-connections": null,
  "/settings/avalon-profile": null,
};

/**
 * A person's own settings, found from the app's settings search; the address opens Avalon's
 * Settings at the one found.
 */
export const AVALON_PROFILE_SETTINGS_SEARCH_ITEMS = [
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
    searchTerms: [
      "avalon legal name address phone number telephone contact state place of supply tax number vat gst gstin ein bank account iban ifsc sort code routing upi invoice",
    ],
  },
  {
    id: "avalon-working-days",
    title: AVALON_WORKDAYS.title,
    to: "/settings/company",
    searchTerms: ["avalon holidays days off weekend working week time off leave company details"],
  },
  {
    id: "avalon-bill-senders",
    title: AVALON_BILL_SENDERS.title,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon billing sender bills email mail address subscription expenses approve"],
  },
  {
    id: "avalon-connections",
    title: AVALON_SETTINGS_PAGE_TITLES.connections,
    to: "/settings/avalon-connections",
    searchTerms: [
      "avalon connected services tools apps integrations add service connect posthog github stripe notion key agents read",
    ],
  },
  {
    id: "avalon-company-mail",
    title: AVALON_CONNECTIONS_LIST.companyMail,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon company mailbox email inbox calendar google gmail microsoft outlook"],
  },
  {
    id: "avalon-github",
    title: AVALON_CONNECTIONS_COPY.github,
    to: "/settings/avalon-connections",
    searchTerms: [
      "avalon github connection connect account repos repositories pull requests watch",
    ],
  },
  {
    id: "avalon-other-services",
    title: AVALON_MAIL_COPY.otherServices,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon add service tool integration api key server custom"],
  },
  {
    id: "avalon-own-mail",
    title: AVALON_CONNECTIONS_LIST.ownMail,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon my personal mailbox email inbox calendar google gmail microsoft outlook"],
  },
  {
    id: "avalon-own-connections",
    title: AVALON_OWN_CONNECTIONS_COPY.title,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon my personal services tools key"],
  },
  {
    id: "avalon-visual-hosts",
    title: AVALON_VISUAL_HOSTS.title,
    to: "/settings/avalon-connections",
    searchTerms: ["avalon seal charts allowed websites maps advanced"],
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
    id: "avalon-brand",
    title: AVALON_BRAND.title,
    to: "/settings/company",
    searchTerms: ["avalon logo colour color font letterhead look invoices"],
  },
  {
    id: "avalon-templates",
    title: AVALON_TEMPLATES.title,
    to: "/settings/company",
    searchTerms: ["avalon template documents invoice receipt letter quote layout"],
  },
  {
    id: "avalon-export",
    title: AVALON_COMPANY_SETTINGS.exportRow,
    to: "/settings/company",
    searchTerms: ["avalon export your data download everything copy archive zip"],
  },
  {
    id: "avalon-promises",
    title: AVALON_PROMISES.title,
    to: "/settings/company",
    searchTerms: ["avalon promises contracts dates due owed renewals notice reminders"],
  },
  {
    id: "avalon-company-changes",
    title: AVALON_COMPANY_CHANGES.title,
    to: "/settings/company",
    searchTerms: ["avalon company history changes undo who changed bank tax access people"],
  },
  {
    id: "avalon-company-text",
    title: AVALON_COMPANY_TEXT.title,
    to: "/settings/company",
    searchTerms: ["avalon company file json text copy details people access"],
  },
  {
    id: "avalon-time-zone",
    title: "Time zone",
    to: "/settings/company",
    searchTerms: ["avalon timezone zone check-ins due dates hours clock"],
  },
  {
    id: "avalon-agents",
    title: AVALON_SETTINGS_PAGE_TITLES.agents,
    to: "/settings/company",
    searchTerms: ["avalon agents character personality pause retire new agent add"],
  },
  {
    id: "avalon-agent-model",
    title: AVALON_AGENTS_PAGE.model,
    to: "/settings/company",
    searchTerms: ["avalon default model effort new agents"],
  },
  {
    id: "avalon-talk-to",
    title: AVALON_TEAM_PAGE.talkTo,
    to: "/settings/company",
    searchTerms: ["avalon team agent company chat who everyone talks to"],
  },
  {
    id: "avalon-team",
    title: AVALON_SETTINGS_PAGE_TITLES.team,
    to: "/settings/company",
    searchTerms: ["avalon people teammates members roles co-owner access remove spaces"],
  },
  {
    id: "avalon-invite",
    title: AVALON_TEAM_ADD,
    to: "/settings/company",
    searchTerms: ["avalon invite invitation link add person people member join"],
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
    // The check-ins that come to you, on Notifications; once called briefs.
    id: "avalon-my-check-ins",
    title: msg("Your check-ins"),
    to: "/settings/avalon-profile",
    searchTerms: [
      "brief briefs",
      "avalon my own morning afternoon evening summary routine schedule time days",
    ],
  },
  {
    id: "avalon-quiet-hours",
    title: "Quiet hours",
    to: "/settings/avalon-profile",
    searchTerms: ["avalon quiet night silence alerts notifications do not disturb sleep"],
  },
  {
    id: "avalon-profile",
    title: AVALON_SETTINGS_PAGE_TITLES.profile,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon my name picture photo avatar roles tags skills how to talk to me"],
  },
  ...AVALON_PROFILE_SETTINGS_SEARCH_ITEMS,
  {
    id: "avalon-devices",
    title: AVALON_DEVICES_COPY.title,
    to: "/settings/avalon-profile",
    searchTerms: [
      "avalon devices phone browser link a device signed in sessions qr code pair remove",
    ],
  },
  {
    // The button on Your devices, found by what someone comes to do.
    id: "avalon-link-device",
    targetId: "avalon-devices",
    title: AVALON_DEVICES_COPY.link,
    to: "/settings/avalon-profile",
    searchTerms: [
      "avalon link a phone add pair my phone tablet laptop new browser qr code sign in",
    ],
  },
  {
    id: "avalon-recovery",
    title: AVALON_RECOVERY_COPY.title,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon recover lost device locked out backup code sign in"],
  },
  {
    id: "avalon-sign-out",
    title: AVALON_OWNER_DEVICE_COPY.signOut.browser,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon sign out log out logout leave this browser"],
  },
  {
    id: "avalon-leave-team",
    title: AVALON_OWNER_DEVICE_COPY.signOut.browser,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon sign out log out logout leave this browser"],
  },
  {
    id: "avalon-theme",
    title: msg("Theme"),
    to: "/settings/avalon-profile",
    searchTerms: ["avalon light dark mode system colour color scheme night"],
    // The app's own Theme comes first where both are listed.
    secondary: true,
  },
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
      "avalon open details record file spaces side panel main view beside chat full page where",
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
    searchTerms: ["avalon host computer server machine update version runs restart phone apps"],
  },
  {
    id: "avalon-backups",
    title: AVALON_HOST_COPY.backups,
    to: "/settings/company",
    searchTerms: ["avalon backup back up now nightly restore"],
  },
  {
    id: "avalon-host-space",
    title: AVALON_HOST_COPY.space,
    to: "/settings/company",
    searchTerms: ["avalon disk space storage free up full"],
  },
  {
    id: "avalon-guides",
    title: AVALON_SETTINGS_PAGE_TITLES.guides,
    to: "/settings/avalon-profile",
    searchTerms: ["avalon help guides how to support contact get help"],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

import { AVALON_CODING_SETTINGS, avalonSettingHidden } from "./avalonNoCode";
import {
  avalonSettingsPageHolding,
  avalonSettingsRowHolding,
  avalonSettingsSubpageHolding,
} from "./avalonSettingsHolding";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export { avalonSettingsPageHolding };

const AVALON_SETTINGS_PATH_PAGES: Readonly<Record<AvalonSettingsPath, AvalonSettingsPage>> = {
  "/settings/company": "company",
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

export type AvalonSettingId = (typeof AVALON_SETTINGS_SEARCH_ITEMS)[number]["id"];

/**
 * Where Avalon's Settings holds the setting a search found by its id: the page, and the row it lands
 * on, if it has one. Null for a setting that isn't Avalon's.
 */
export const avalonSettingFound = (id: string) => AVALON_SETTINGS_FOUND.get(id) ?? null;

/** What this person holds: the pages Settings lists for them, and settings those pages don't show. */
export interface AvalonSettingsReach {
  readonly pages: ReadonlySet<AvalonSettingsPage>;
  readonly absent: Readonly<Partial<Record<AvalonSettingId, boolean>>>;
}

/**
 * Where a found setting opens for this person: the page, the row it lands on and, for one inside a
 * subpage, that subpage. Null when no page of theirs shows it.
 */
export function avalonSettingOpens(id: string, reach: AvalonSettingsReach) {
  const found = avalonSettingFound(id);
  if (found === null || (reach.absent as Readonly<Record<string, boolean>>)[id] === true)
    return null;
  // Whoever holds the company but not its agents finds Stop on Company details.
  const page = id === "avalon-stop" && !reach.pages.has("agents") ? "company" : found.page;
  if (!reach.pages.has(page)) return null;
  // A teammate's own mail rules are on Connections itself; the company's have a subpage.
  const onPage = id === "avalon-mail-rules" && reach.absent["avalon-other-services"] === true;
  const open = onPage ? undefined : avalonSettingsSubpageHolding(id);
  return { page, target: found.target, open };
}

const AVALON_SEARCH_IDS: ReadonlySet<string> = new Set(
  AVALON_SETTINGS_SEARCH_ITEMS.map((item) => item.id),
);

/**
 * What the app's settings search leaves out for Avalon: Avalon's own settings without a host running
 * Avalon, in the Avalon web app the coding settings, and over Avalon the
 * coding pages the sidebar leaves out (`codingPagesHidden`).
 */
export const avalonSettingsSearchHidden =
  (
    avalon: {
      readonly host: boolean;
      readonly codingPagesHidden?: boolean;
    },
    avalonOnly = AVALON_WEB_ONLY,
  ) =>
  (item: SettingsSearchItem): boolean =>
    (AVALON_SEARCH_IDS.has(item.id) && !avalon.host) ||
    (avalonOnly && (AVALON_CODING_SETTINGS.has(item.to) || avalonSettingHidden(item.id, true))) ||
    (avalon.codingPagesHidden === true && AVALON_CODING_SETTINGS.has(item.to));
