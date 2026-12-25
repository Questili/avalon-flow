import {
  AVALON_SETTINGS_PAGE_TITLES,
  type AvalonSettingsGroup,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { mSource, msg, useMessages } from "gt-react";
import {
  ActivityIcon,
  BellIcon,
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  Building2Icon,
  CircleUserIcon,
  HardDriveIcon,
  InfoIcon,
  KeyRoundIcon,
  type LucideIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PlugIcon,
  ScrollTextIcon,
  ShareIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";

import {
  type CommandPaletteActionItem,
  filterCommandPaletteGroups,
  ITEM_ICON_CLASS,
} from "../components/CommandPalette.logic";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { avalonSettingsShown } from "./avalonNoCode";
import { openAvalonSettings } from "./avalonSettingsAddress";
import {
  AVALON_SETTINGS_SEARCH_ITEMS,
  avalonSettingOpens,
  type AvalonSettingsReach,
} from "./avalonSettingsSearch";

export const AVALON_SETTINGS_PAGE_ICONS: Readonly<Record<AvalonSettingsPage, LucideIcon>> = {
  profile: CircleUserIcon,
  devices: MonitorSmartphoneIcon,
  notifications: BellIcon,
  appearance: PaletteIcon,
  company: Building2Icon,
  team: UsersIcon,
  connections: PlugIcon,
  agents: BotIcon,
  rules: ScrollTextIcon,
  memory: BrainIcon,
  host: HardDriveIcon,
  guides: BookOpenIcon,
};

export const AVALON_THIS_COMPUTER = msg("This computer");

const THIS_COMPUTER_LINKS = [
  {
    to: "/settings/providers",
    label: msg("AI accounts"),
    icon: KeyRoundIcon,
    searchTerms: ["providers sign in subscription model claude codex login account"],
  },
  {
    to: "/settings/access",
    label: msg("Sharing & access"),
    icon: ShareIcon,
    searchTerms: ["remote network pairing link devices tailscale tunnel"],
  },
  {
    to: "/settings/maintenance",
    label: msg("Maintenance"),
    icon: WrenchIcon,
    searchTerms: ["storage diagnostics updates keep awake background"],
  },
  {
    to: "/settings/about",
    label: msg("About"),
    icon: InfoIcon,
    searchTerms: ["version licenses privacy"],
  },
  {
    to: "/usage",
    label: msg("Usage"),
    icon: ActivityIcon,
    searchTerms: ["cost tokens limits spend"],
  },
] as const;

/** The app's own pages for this computer, where the session can open them. */
export const avalonThisComputerLinks = () =>
  isChatOnlySession() ? [] : avalonSettingsShown(THIS_COMPUTER_LINKS);

/** A setting a search found: where in Avalon's Settings it opens, or null for a page of the app's. */
export interface AvalonSettingsRow extends CommandPaletteActionItem {
  /** The page it is on, or the part of the menu that lists the page it names. */
  readonly description: string;
  readonly opens: ReturnType<typeof avalonSettingOpens>;
}

/** Every setting this person can open, for Settings' own search and the command palette alike. */
export function useAvalonSettingsRows(
  reach: AvalonSettingsReach & { readonly groups: ReadonlyArray<AvalonSettingsGroup> },
): ReadonlyArray<AvalonSettingsRow> {
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  // Matches the English and the displayed language, like the app's settings search.
  const terms = (all: ReadonlyArray<string>) => all.flatMap((term) => [m(term), mSource(term)]);
  const settings = AVALON_SETTINGS_SEARCH_ITEMS.flatMap((item): AvalonSettingsRow[] => {
    const opens = avalonSettingOpens(item.id, reach);
    if (opens === null) return [];
    const Icon = AVALON_SETTINGS_PAGE_ICONS[opens.page];
    const page = AVALON_SETTINGS_PAGE_TITLES[opens.page];
    const group = reach.groups.find((one) => one.pages.includes(opens.page));
    return [
      {
        kind: "action",
        value: `setting:${item.id}`,
        searchTerms: terms([item.title, page, ...item.searchTerms]),
        title: m(item.title),
        // A page found by its own name says which part of the menu it is in.
        description: m(item.title === page && group !== undefined ? group.title : page),
        icon: <Icon className={ITEM_ICON_CLASS} />,
        opens,
        run: async () =>
          openAvalonSettings(router.history, opens.page, { at: opens.target, open: opens.open }),
      },
    ];
  });
  const links = avalonThisComputerLinks().map((link): AvalonSettingsRow => ({
    kind: "action",
    value: `setting:${link.to}`,
    searchTerms: terms([link.label, AVALON_THIS_COMPUTER, ...link.searchTerms]),
    title: m(link.label),
    description: m(AVALON_THIS_COMPUTER),
    icon: <link.icon className={ITEM_ICON_CLASS} />,
    opens: null,
    run: async () => {
      await navigate({ to: link.to });
    },
  }));
  return [...settings, ...links];
}

/** The settings `query` finds, ranked as the command palette ranks them. */
export const avalonSettingsRowsFound = (
  rows: ReadonlyArray<AvalonSettingsRow>,
  query: string,
): ReadonlyArray<AvalonSettingsRow> => {
  const byValue = new Map(rows.map((row) => [row.value, row]));
  return filterCommandPaletteGroups({
    activeGroups: [],
    query: query.replace(/^>+/, ""),
    isInSubmenu: false,
    projectSearchItems: [],
    settingsSearchItems: rows,
    threadSearchItems: [],
  }).flatMap((group) => group.items.flatMap((item) => byValue.get(item.value) ?? []));
};
