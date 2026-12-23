import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink, type AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_SETTINGS_MOVED,
  AVALON_SETTINGS_PAGE_TITLES,
  AVALON_SETTINGS_SECTIONS,
  AVALON_SETTINGS_SECTION_TITLES,
  avalonSettingsGroups,
  avalonSettingsMenuEntries,
  avalonSettingsPageOf,
  type AvalonSettingsGroup,
  type AvalonSettingsMenuId,
  type AvalonSettingsPage,
  type AvalonSettingsSection as AvalonMenuSection,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link, Navigate, useLocation, useRouter } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  BellIcon,
  BookOpenIcon,
  Building2Icon,
  EyeIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleUserIcon,
  HardDriveIcon,
  KeyRoundIcon,
  PlugIcon,
  TrendingUpIcon,
  BrainIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { AppRouteModalClose } from "../components/AppRouteModal";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { Button } from "../components/ui/button";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { cn } from "../lib/utils";
import { AvalonCheckInsPage } from "./AvalonCheckIns";
import { AvalonConnectServer } from "./AvalonConnectServer";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsNotifications } from "./settings/AvalonNotificationsPage";
import { avalonSettingsShown } from "./avalonNoCode";
import {
  avalonMovedSettingsSearch,
  openAvalonSettings,
  useAvalonSettingLanding,
} from "./avalonSettingsAddress";
import { AvalonTeamView } from "./AvalonTeamView";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonSectionOn } from "./useAvalonShell";
import {
  useAvalonOwnerLevel,
  useAvalonPlaceReach,
  useAvalonSeesClients,
} from "./useAvalonOwnerLevel";
import { AvalonAgentsPage } from "./settings/AvalonAgentsPage";
import { AvalonAppearancePage } from "./settings/AvalonAppearancePage";
import { AvalonCompanyPage } from "./settings/AvalonCompanyPage";
import { AvalonConnectionsPage } from "./settings/AvalonConnectionsPage";
import { AvalonDealsPage } from "./settings/AvalonDealsPage";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AvalonGuidesPage } from "./settings/AvalonGuidesPage";
import { AvalonSectionsPage } from "./settings/AvalonSectionsPage";
import { AvalonHostPage } from "./settings/AvalonHostPage";
import { AvalonMemoryPage } from "./settings/AvalonMemoryPage";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoading,
  AvalonSettingsPage as AvalonSettingsLayout,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonRulesPage } from "./settings/AvalonRulesPage";
import { AvalonProfilePage } from "./settings/AvalonProfilePage";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalFrame,
} from "./settings/AvalonSettingsModalFrame";
import { AvalonSettingsSubpage, AvalonSettingsTrail } from "./settings/AvalonSettingsSubpage";
import type { AvalonSettingsTarget } from "./settings/avalonSettingsTarget";

const MENU_ICON: Readonly<Record<AvalonSettingsMenuId, LucideIcon>> = {
  profile: CircleUserIcon,
  team: UsersIcon,
  rules: BrainIcon,
  workspace: Building2Icon,
  connections: PlugIcon,
  activity: EyeIcon,
};

// An entry whose one page is not its namesake (a teammate's Deals) keeps that page's own icon.
const PAGE_ICON: Partial<Record<AvalonSettingsPage, LucideIcon>> = {
  notifications: BellIcon,
  deals: TrendingUpIcon,
  host: HardDriveIcon,
};

type AvalonMenuEntry = {
  readonly id: AvalonSettingsMenuId;
  readonly section: AvalonMenuSection;
  readonly title: string;
  readonly icon: LucideIcon;
  /** The pages this person may open, in order; never empty. */
  readonly pages: ReadonlyArray<AvalonSettingsPage>;
};

function avalonSettingsMenu(
  groups: ReadonlyArray<AvalonSettingsGroup>,
): ReadonlyArray<AvalonMenuEntry> {
  return avalonSettingsMenuEntries(groups).map((entry) => ({
    id: entry.id,
    section: entry.section,
    title: entry.title,
    pages: entry.pages,
    icon:
      (entry.singleOther && entry.pages[0] !== undefined ? PAGE_ICON[entry.pages[0]] : undefined) ??
      MENU_ICON[entry.id],
  }));
}

const THIS_COMPUTER = [
  { to: "/settings/access", label: "Sharing & access" },
  { to: "/settings/maintenance", label: "Maintenance" },
  { to: "/settings/about", label: "About" },
  { to: "/usage", label: "Usage" },
] as const;

function useAvalonSettingsGroups(environmentId: EnvironmentId): ReadonlyArray<AvalonSettingsGroup> {
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  // A teammate's Deals page goes with Deals; the owner level keeps it, for its switch.
  const seesClients = useAvalonSeesClients(environmentId);
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const deals = seesClients && dealsOn;
  const company = useAtomValue(avalonClient.companyRead.permissionAtom(environmentId));
  const agents = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const rules = useAtomValue(avalonClient.memorySaveRules.permissionAtom(environmentId));
  // The owner level, or a teammate handed `people`, as the host gates `avalon.people.createInvite`.
  const team = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  return avalonSettingsGroups({
    ownerLevel,
    company,
    computer: !isChatOnlySession(),
    notifications: true,
    deals,
    agents,
    rules,
    team,
  });
}

/**
 * An old settings address opens the current Settings page once the host has named a company.
 */
export function AvalonSettingsMoved(props: {
  readonly page: AvalonSettingsPage;
  readonly fallback?: React.ReactNode;
}) {
  const host = useAvalonHost();
  const hash = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  // As the address named it on arrival; the redirect itself takes the hash away.
  const [found] = useState(hash);
  const search = avalonMovedSettingsSearch(host, props.page, found);
  if (search !== null) return <Navigate to="/avalon" search={search} replace />;
  return props.fallback === undefined ? (
    <AvalonSettingsHostUnavailable host={host} />
  ) : (
    props.fallback
  );
}

// A segmented control's unpicked options are muted text on its grey track, 4.1:1 on light; 4.5:1 here.
const AVALON_SEGMENTED_CONTRAST =
  "[&_[data-slot=toggle-group][data-variant=segmented]]:[--contrast-muted-foreground:color-mix(in_oklab,var(--contrast-foreground)_70%,var(--muted))]";

// A still ring, not the focus outline, so a click marks the row as Enter does; no motion.
const AVALON_FOUND_MARK =
  "[&_[data-avalon-setting-found]]:rounded-xl [&_[data-avalon-setting-found]]:outline-none [&_[data-avalon-setting-found]]:ring-2 [&_[data-avalon-setting-found]]:ring-primary/60 [&_[data-avalon-setting-found]]:ring-offset-4 [&_[data-avalon-setting-found]]:ring-offset-background";

/**
 * Settings, open over the Avalon page on screen while the address names a section. It stays open
 * for the same company while its host is offline, so a dropped connection never closes what is
 * being typed; each page says it is offline its own way.
 */
export function AvalonSettingsModalBody({ section }: { readonly section: string }) {
  const host = useAvalonHost();
  const target = avalonHostKeptTarget(host);
  if (target !== null) return <AvalonSettingsModal target={target} section={section} />;
  return (
    <AvalonSettingsModalFrame>
      <AvalonSettingsHostUnavailable host={host} />
    </AvalonSettingsModalFrame>
  );
}

function AvalonSettingsHostUnavailable({ host }: { readonly host: AvalonHost }) {
  const m = useMessages();
  const link = avalonHostLink(host);
  const waiting =
    link === "connecting" ||
    (link === "connected" && host._tag === "host" && host.probe._tag === "pending");
  const offline = link === "offline" && host._tag === "host";
  return (
    <AvalonSettingsLayout>
      {waiting ? (
        <AvalonSettingsSection>
          <AvalonSettingsLoading />
        </AvalonSettingsSection>
      ) : offline ? (
        <AvalonSettingsSection title={m(AVALON_OFFLINE_PAGE.title)}>
          <AvalonSettingsEmpty>{m(AVALON_OFFLINE_PAGE.detail)}</AvalonSettingsEmpty>
        </AvalonSettingsSection>
      ) : (
        <AvalonConnectServer />
      )}
    </AvalonSettingsLayout>
  );
}

/**
 * Account, Team & Agents, Workspace, and Advanced, as on the phone; This computer (where the
 * session has the app's own settings) and Get help live under Advanced. Wide, the groups sit
 * beside the open section; narrow, the groups are the first screen and each section opens over
 * them.
 */
function AvalonSettingsModal(props: {
  readonly target: AvalonSettingsTarget;
  readonly section: string;
}) {
  const { target } = props;
  const router = useRouter();
  const groups = useAvalonSettingsGroups(target.environmentId);
  // A teammate's session learns from the host whether they run the company; until it has said,
  // a Company section waits rather than showing a co-owner their profile.
  const reach = useAvalonPlaceReach(target.environmentId);
  const known = !isChatOnlySession() || reach !== null;
  const wanted = AVALON_SETTINGS_MOVED[props.section] ?? props.section;
  const atIndex = wanted === "";
  // A section this person can't open shows their own profile, not a refusal.
  const page = avalonSettingsPageOf(wanted, groups);
  const waiting = !atIndex && page !== wanted && !known;
  const hasSpaces = groups.some((group) => group.pages.includes("sections"));
  const dealsUnderSpaces = hasSpaces && page === "deals";
  const hub = avalonSettingsMenu(groups).find((entry) => entry.pages.includes(page));
  const show = (section: AvalonSettingsPage | "") => openAvalonSettings(router.history, section);
  const landing = useAvalonSettingLanding();
  const [backSlot, setBackSlot] = useState<HTMLElement | null>(null);
  const [trailSlot, setTrailSlot] = useState<HTMLElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  return (
    <div className="relative flex min-h-0 flex-1">
      <nav
        aria-label="Settings sections"
        className={cn(
          "flex w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-full max-md:border-e-0",
          atIndex ? null : "max-md:hidden",
        )}
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2 md:hidden">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{AVALON_SETTINGS_TITLE}</h1>
          <AppRouteModalClose />
        </header>
        <SidebarContent className="overflow-x-hidden">
          <SidebarGroup>
            <AvalonSettingsMenu groups={groups} active={page} onOpen={(section) => show(section)} />
          </SidebarGroup>
        </SidebarContent>
      </nav>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", atIndex ? "max-md:hidden" : null)}>
        <header className="group/avalon-settings-header flex h-12 shrink-0 items-center gap-2 border-b ps-2 pe-2 md:has-[[data-avalon-settings-back]]:ps-2 md:ps-5">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Back to Settings"
            className="md:hidden group-has-[[data-avalon-settings-back]]/avalon-settings-header:hidden"
            onClick={() => show("")}
          >
            <ArrowLeftIcon />
          </Button>
          <span ref={setBackSlot} className="contents" />
          <WorkspaceBreadcrumb ariaLabel={AVALON_SETTINGS_TITLE}>
            <WorkspaceBreadcrumbItem>
              <span className="truncate">{AVALON_SETTINGS_TITLE}</span>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current={!dealsUnderSpaces}>
              <h2 className="truncate">
                {AVALON_SETTINGS_PAGE_TITLES[dealsUnderSpaces ? "sections" : page]}
              </h2>
            </WorkspaceBreadcrumbItem>
            <span ref={setTrailSlot} className="contents" />
          </WorkspaceBreadcrumb>
          <div className="ms-auto flex shrink-0 items-center">
            <AppRouteModalClose />
          </div>
        </header>
        <div
          ref={(node) => {
            landing(node);
            setScroller(node);
          }}
          className={cn(
            // A stable gutter, so a page tall enough to scroll keeps its column where the rest have it.
            "flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]",
            AVALON_FOUND_MARK,
            AVALON_SEGMENTED_CONTRAST,
          )}
        >
          <AvalonSettingsTrail value={{ back: backSlot, trail: trailSlot, scroller }}>
            {waiting || dealsUnderSpaces ? null : (
              <AvalonSettingsTabs hub={hub} page={page} onOpen={show} />
            )}
            {/* Keyed by page, so a drill-in left open on one page never shows on the next. */}
            {waiting ? null : dealsUnderSpaces ? (
              <AvalonSettingsSubpage
                title={AVALON_SETTINGS_PAGE_TITLES.deals}
                backTo={AVALON_SETTINGS_PAGE_TITLES.sections}
                onBack={() => show("sections")}
              >
                <AvalonDealsPage {...target} />
              </AvalonSettingsSubpage>
            ) : (
              <AvalonSettingsPageBody key={page} page={page} target={target} />
            )}
          </AvalonSettingsTrail>
        </div>
      </div>
    </div>
  );
}

function AvalonSettingsMenu(props: {
  readonly groups: ReadonlyArray<AvalonSettingsGroup>;
  readonly active: AvalonSettingsPage | null;
  readonly onOpen: (page: AvalonSettingsPage) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = avalonHostKeptTarget(useAvalonHost());
  const attention = useAvalonComputerAttention(avalonClient, target);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const menu = avalonSettingsMenu(props.groups);
  const computer = props.groups.some((group) => group.id === "computer");
  const advancedTitle = gt`Advanced`;
  const aiAccountsAllowed =
    computer &&
    avalonSettingsShown([{ to: "/settings/providers", label: "AI accounts" }]).length > 0;
  return (
    // The sidebar's muted text at 80% reads 3.2:1 on light; Settings' labels need 4.5:1.
    <div className="flex flex-col gap-4 [--contrast-sidebar-muted-foreground:color-mix(in_oklab,var(--contrast-sidebar-foreground)_75%,var(--sidebar))]">
      {AVALON_SETTINGS_SECTIONS.map((section) => {
        const entries = menu.filter((entry) => entry.section === section);
        if (entries.length === 0 && !(section === "teamAgents" && aiAccountsAllowed)) return null;
        const title = m(AVALON_SETTINGS_SECTION_TITLES[section]);
        return (
          <section key={section} aria-label={title} className="flex flex-col gap-1">
            <h3 className="px-2 text-xs font-medium text-sidebar-muted-foreground/80">{title}</h3>
            <SidebarMenu>
              {entries.map((entry) => {
                const [first] = entry.pages;
                const Icon = entry.icon;
                const active =
                  props.active !== null &&
                  (entry.pages.includes(props.active) ||
                    (props.active === "deals" && entry.pages.includes("sections")));
                return (
                  <SidebarMenuItem key={entry.id}>
                    <SidebarMenuButton
                      isActive={active}
                      aria-current={active ? "page" : undefined}
                      data-avalon-settings-section={entry.id}
                      onClick={() => {
                        if (first !== undefined) props.onOpen(first);
                      }}
                    >
                      <Icon />
                      <span className="truncate">{m(entry.title)}</span>
                      {attention && entry.pages.includes("host") ? (
                        <span className="size-2 shrink-0 rounded-full bg-destructive">
                          <span className="sr-only">{m(AVALON_HOST_STATUS_COPY.attention)}</span>
                        </span>
                      ) : null}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
              {section === "teamAgents" && aiAccountsAllowed ? (
                <SidebarMenuItem>
                  <SidebarMenuButton render={<Link to="/settings/providers" />}>
                    <KeyRoundIcon />
                    <span className="truncate">{m(AVALON_GUIDE_COPY.aiAccounts)}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ) : null}
            </SidebarMenu>
          </section>
        );
      })}
      <section aria-label={m(AVALON_GUIDE_COPY.helpAndGuides)} className="flex flex-col gap-1">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={props.active === "guides"}
              aria-current={props.active === "guides" ? "page" : undefined}
              data-avalon-settings-section="guides"
              onClick={() => props.onOpen("guides")}
            >
              <BookOpenIcon />
              <span className="truncate">{m(AVALON_GUIDE_COPY.helpAndGuides)}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </section>
      {computer ? (
        <section aria-label={advancedTitle} className="flex flex-col gap-1">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen(!advancedOpen)}
              >
                {advancedOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                <span className="truncate">{advancedTitle}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          {advancedOpen ? (
            <div className="flex flex-col gap-1 ps-2">
              <div className="flex flex-col gap-1">
                <h3 className="px-2 pt-1 text-xs font-medium text-sidebar-muted-foreground/80">
                  {props.groups.find((group) => group.id === "computer")?.title}
                </h3>
                <SidebarMenu>
                  {avalonSettingsShown(THIS_COMPUTER).map((item) => (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton render={<Link to={item.to} />}>
                        <span className="truncate">{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** An entry's pages as tabs over the open one; an entry of one page has none. */
function AvalonSettingsTabs(props: {
  readonly hub: AvalonMenuEntry | undefined;
  readonly page: AvalonSettingsPage;
  readonly onOpen: (page: AvalonSettingsPage) => void;
}) {
  const m = useMessages();
  const pages = props.hub?.pages ?? [];
  if (props.hub === undefined || pages.length < 2) return null;
  // Pinned, so a tall page never scrolls its sibling tabs out of reach.
  return (
    <div className="sticky top-0 z-10 shrink-0 bg-background">
      <div className="mx-auto w-full max-w-3xl overflow-x-auto px-4 pt-4 pb-2 sm:px-6">
        <ToggleGroup
          aria-label={m(props.hub.title)}
          value={[props.page]}
          onValueChange={(value) => {
            const next = pages.find((one) => one === value[0]);
            if (next !== undefined) props.onOpen(next);
          }}
        >
          {pages.map((one) => (
            <Toggle key={one} value={one}>
              {m(AVALON_SETTINGS_PAGE_TITLES[one])}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}

function AvalonSettingsPageBody(props: {
  readonly page: AvalonSettingsPage;
  readonly target: AvalonSettingsTarget;
}) {
  const { target } = props;
  // Each page is one component in its own file, so pages change without touching this one.
  switch (props.page) {
    case "profile":
      return <AvalonProfilePage {...target} />;
    case "notifications":
      return <AvalonSettingsNotifications {...target} />;
    case "appearance":
      return <AvalonAppearancePage {...target} />;
    case "team":
      return <AvalonTeamView key={target.orgId} {...target} />;
    case "agents":
      return <AvalonAgentsPage {...target} />;
    case "check-ins":
      return <AvalonCheckInsPage {...target} />;
    case "connections":
      return <AvalonConnectionsPage />;
    case "sections":
      return <AvalonSectionsPage target={target} />;
    case "deals":
      return <AvalonDealsPage {...target} />;
    case "memory":
      return <AvalonMemoryPage {...target} />;
    case "rules":
      return <AvalonRulesPage key={target.orgId} {...target} />;
    case "company":
      return <AvalonCompanyPage />;
    case "host":
      return <AvalonHostPage {...target} />;
    case "guides":
      return <AvalonGuidesPage {...target} />;
  }
}
