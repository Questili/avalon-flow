import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { KIN_OFFLINE_PAGE } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink, type KinHost } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_SETTINGS_MOVED,
  KIN_SETTINGS_PAGE_TITLES,
  KIN_SETTINGS_SECTIONS,
  KIN_SETTINGS_SECTION_TITLES,
  kinSettingsGroups,
  kinSettingsMenuEntries,
  kinSettingsPageOf,
  type KinSettingsGroup,
  type KinSettingsMenuId,
  type KinSettingsPage,
  type KinSettingsSection as KinMenuSection,
} from "@t3tools/client-runtime/kin/kinNavigation";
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
import { isChatOnlySession } from "./kinChatOnlySession";
import { cn } from "../lib/utils";
import { KinCheckInsPage } from "./KinCheckIns";
import { KinConnectServer } from "./KinConnectServer";
import { kinClient } from "./kinClient";
import { KinSettingsNotifications } from "./settings/KinNotificationsPage";
import { kinSettingsShown } from "./kinNoCode";
import {
  kinMovedSettingsSearch,
  openKinSettings,
  useKinSettingLanding,
} from "./kinSettingsAddress";
import { KinTeamView } from "./KinTeamView";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSectionOn } from "./useKinShell";
import { useKinOwnerLevel, useKinPlaceReach, useKinSeesClients } from "./useKinOwnerLevel";
import { KinAgentsPage } from "./settings/KinAgentsPage";
import { KinAppearancePage } from "./settings/KinAppearancePage";
import { KinCompanyPage } from "./settings/KinCompanyPage";
import { KinConnectionsPage } from "./settings/KinConnectionsPage";
import { KinDealsPage } from "./settings/KinDealsPage";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { KinGuidesPage } from "./settings/KinGuidesPage";
import { KinSectionsPage } from "./settings/KinSectionsPage";
import { KinHostPage } from "./settings/KinHostPage";
import { KinMemoryPage } from "./settings/KinMemoryPage";
import {
  KinSettingsEmpty,
  KinSettingsLoading,
  KinSettingsPage as KinSettingsLayout,
  KinSettingsSection,
} from "./settings/KinSettingsLayout";
import { KinRulesPage } from "./settings/KinRulesPage";
import { KinProfilePage } from "./settings/KinProfilePage";
import { KIN_SETTINGS_TITLE, KinSettingsModalFrame } from "./settings/KinSettingsModalFrame";
import { KinSettingsSubpage, KinSettingsTrail } from "./settings/KinSettingsSubpage";
import type { KinSettingsTarget } from "./settings/kinSettingsTarget";

const MENU_ICON: Readonly<Record<KinSettingsMenuId, LucideIcon>> = {
  profile: CircleUserIcon,
  team: UsersIcon,
  rules: BrainIcon,
  workspace: Building2Icon,
  connections: PlugIcon,
  activity: EyeIcon,
};

// An entry whose one page is not its namesake (a teammate's Deals) keeps that page's own icon.
const PAGE_ICON: Partial<Record<KinSettingsPage, LucideIcon>> = {
  notifications: BellIcon,
  deals: TrendingUpIcon,
  host: HardDriveIcon,
};

type KinMenuEntry = {
  readonly id: KinSettingsMenuId;
  readonly section: KinMenuSection;
  readonly title: string;
  readonly icon: LucideIcon;
  /** The pages this person may open, in order; never empty. */
  readonly pages: ReadonlyArray<KinSettingsPage>;
};

function kinSettingsMenu(groups: ReadonlyArray<KinSettingsGroup>): ReadonlyArray<KinMenuEntry> {
  return kinSettingsMenuEntries(groups).map((entry) => ({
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

function useKinSettingsGroups(environmentId: EnvironmentId): ReadonlyArray<KinSettingsGroup> {
  const ownerLevel = useKinOwnerLevel(environmentId);
  // A teammate's Deals page goes with Deals; the owner level keeps it, for its switch.
  const seesClients = useKinSeesClients(environmentId);
  const dealsOn = useKinSectionOn(environmentId, "deals");
  const deals = seesClients && dealsOn;
  const company = useAtomValue(kinClient.companyRead.permissionAtom(environmentId));
  const agents = useAtomValue(kinClient.leadCreate.permissionAtom(environmentId));
  const rules = useAtomValue(kinClient.memorySaveRules.permissionAtom(environmentId));
  // The owner level, or a teammate handed `people`, as the host gates `kin.people.createInvite`.
  const team = useAtomValue(kinClient.inviteCreate.permissionAtom(environmentId));
  return kinSettingsGroups({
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
export function KinSettingsMoved(props: {
  readonly page: KinSettingsPage;
  readonly fallback?: React.ReactNode;
}) {
  const host = useKinHost();
  const hash = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  // As the address named it on arrival; the redirect itself takes the hash away.
  const [found] = useState(hash);
  const search = kinMovedSettingsSearch(host, props.page, found);
  if (search !== null) return <Navigate to="/kin" search={search} replace />;
  return props.fallback === undefined ? <KinSettingsHostUnavailable host={host} /> : props.fallback;
}

// A segmented control's unpicked options are muted text on its grey track, 4.1:1 on light; 4.5:1 here.
const KIN_SEGMENTED_CONTRAST =
  "[&_[data-slot=toggle-group][data-variant=segmented]]:[--contrast-muted-foreground:color-mix(in_oklab,var(--contrast-foreground)_70%,var(--muted))]";

// A still ring, not the focus outline, so a click marks the row as Enter does; no motion.
const KIN_FOUND_MARK =
  "[&_[data-kin-setting-found]]:rounded-xl [&_[data-kin-setting-found]]:outline-none [&_[data-kin-setting-found]]:ring-2 [&_[data-kin-setting-found]]:ring-primary/60 [&_[data-kin-setting-found]]:ring-offset-4 [&_[data-kin-setting-found]]:ring-offset-background";

/**
 * Settings, open over the Kin page on screen while the address names a section. It stays open
 * for the same company while its host is offline, so a dropped connection never closes what is
 * being typed; each page says it is offline its own way.
 */
export function KinSettingsModalBody({ section }: { readonly section: string }) {
  const host = useKinHost();
  const target = kinHostKeptTarget(host);
  if (target !== null) return <KinSettingsModal target={target} section={section} />;
  return (
    <KinSettingsModalFrame>
      <KinSettingsHostUnavailable host={host} />
    </KinSettingsModalFrame>
  );
}

function KinSettingsHostUnavailable({ host }: { readonly host: KinHost }) {
  const m = useMessages();
  const link = kinHostLink(host);
  const waiting =
    link === "connecting" ||
    (link === "connected" && host._tag === "host" && host.probe._tag === "pending");
  const offline = link === "offline" && host._tag === "host";
  return (
    <KinSettingsLayout>
      {waiting ? (
        <KinSettingsSection>
          <KinSettingsLoading />
        </KinSettingsSection>
      ) : offline ? (
        <KinSettingsSection title={m(KIN_OFFLINE_PAGE.title)}>
          <KinSettingsEmpty>{m(KIN_OFFLINE_PAGE.detail)}</KinSettingsEmpty>
        </KinSettingsSection>
      ) : (
        <KinConnectServer />
      )}
    </KinSettingsLayout>
  );
}

/**
 * Account, Team & Agents, Workspace, and Advanced, as on the phone; This computer (where the
 * session has the app's own settings) and Get help live under Advanced. Wide, the groups sit
 * beside the open section; narrow, the groups are the first screen and each section opens over
 * them.
 */
function KinSettingsModal(props: { readonly target: KinSettingsTarget; readonly section: string }) {
  const { target } = props;
  const router = useRouter();
  const groups = useKinSettingsGroups(target.environmentId);
  // A teammate's session learns from the host whether they run the company; until it has said,
  // a Company section waits rather than showing a co-owner their profile.
  const reach = useKinPlaceReach(target.environmentId);
  const known = !isChatOnlySession() || reach !== null;
  const wanted = KIN_SETTINGS_MOVED[props.section] ?? props.section;
  const atIndex = wanted === "";
  // A section this person can't open shows their own profile, not a refusal.
  const page = kinSettingsPageOf(wanted, groups);
  const waiting = !atIndex && page !== wanted && !known;
  const hasSpaces = groups.some((group) => group.pages.includes("sections"));
  const dealsUnderSpaces = hasSpaces && page === "deals";
  const hub = kinSettingsMenu(groups).find((entry) => entry.pages.includes(page));
  const show = (section: KinSettingsPage | "") => openKinSettings(router.history, section);
  const landing = useKinSettingLanding();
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
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{KIN_SETTINGS_TITLE}</h1>
          <AppRouteModalClose />
        </header>
        <SidebarContent className="overflow-x-hidden">
          <SidebarGroup>
            <KinSettingsMenu groups={groups} active={page} onOpen={(section) => show(section)} />
          </SidebarGroup>
        </SidebarContent>
      </nav>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", atIndex ? "max-md:hidden" : null)}>
        <header className="group/kin-settings-header flex h-12 shrink-0 items-center gap-2 border-b ps-2 pe-2 md:has-[[data-kin-settings-back]]:ps-2 md:ps-5">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Back to Settings"
            className="md:hidden group-has-[[data-kin-settings-back]]/kin-settings-header:hidden"
            onClick={() => show("")}
          >
            <ArrowLeftIcon />
          </Button>
          <span ref={setBackSlot} className="contents" />
          <WorkspaceBreadcrumb ariaLabel={KIN_SETTINGS_TITLE}>
            <WorkspaceBreadcrumbItem>
              <span className="truncate">{KIN_SETTINGS_TITLE}</span>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current={!dealsUnderSpaces}>
              <h2 className="truncate">
                {KIN_SETTINGS_PAGE_TITLES[dealsUnderSpaces ? "sections" : page]}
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
            KIN_FOUND_MARK,
            KIN_SEGMENTED_CONTRAST,
          )}
        >
          <KinSettingsTrail value={{ back: backSlot, trail: trailSlot, scroller }}>
            {waiting || dealsUnderSpaces ? null : (
              <KinSettingsTabs hub={hub} page={page} onOpen={show} />
            )}
            {/* Keyed by page, so a drill-in left open on one page never shows on the next. */}
            {waiting ? null : dealsUnderSpaces ? (
              <KinSettingsSubpage
                title={KIN_SETTINGS_PAGE_TITLES.deals}
                backTo={KIN_SETTINGS_PAGE_TITLES.sections}
                onBack={() => show("sections")}
              >
                <KinDealsPage {...target} />
              </KinSettingsSubpage>
            ) : (
              <KinSettingsPageBody key={page} page={page} target={target} />
            )}
          </KinSettingsTrail>
        </div>
      </div>
    </div>
  );
}

function KinSettingsMenu(props: {
  readonly groups: ReadonlyArray<KinSettingsGroup>;
  readonly active: KinSettingsPage | null;
  readonly onOpen: (page: KinSettingsPage) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = kinHostKeptTarget(useKinHost());
  const attention = useKinComputerAttention(kinClient, target);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const menu = kinSettingsMenu(props.groups);
  const computer = props.groups.some((group) => group.id === "computer");
  const advancedTitle = gt`Advanced`;
  const aiAccountsAllowed =
    computer && kinSettingsShown([{ to: "/settings/providers", label: "AI accounts" }]).length > 0;
  return (
    // The sidebar's muted text at 80% reads 3.2:1 on light; Settings' labels need 4.5:1.
    <div className="flex flex-col gap-4 [--contrast-sidebar-muted-foreground:color-mix(in_oklab,var(--contrast-sidebar-foreground)_75%,var(--sidebar))]">
      {KIN_SETTINGS_SECTIONS.map((section) => {
        const entries = menu.filter((entry) => entry.section === section);
        if (entries.length === 0 && !(section === "teamAgents" && aiAccountsAllowed)) return null;
        const title = m(KIN_SETTINGS_SECTION_TITLES[section]);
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
                      data-kin-settings-section={entry.id}
                      onClick={() => {
                        if (first !== undefined) props.onOpen(first);
                      }}
                    >
                      <Icon />
                      <span className="truncate">{m(entry.title)}</span>
                      {attention && entry.pages.includes("host") ? (
                        <span className="size-2 shrink-0 rounded-full bg-destructive">
                          <span className="sr-only">{m(KIN_HOST_STATUS_COPY.attention)}</span>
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
                    <span className="truncate">{m(KIN_GUIDE_COPY.aiAccounts)}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ) : null}
            </SidebarMenu>
          </section>
        );
      })}
      <section aria-label={m(KIN_GUIDE_COPY.helpAndGuides)} className="flex flex-col gap-1">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={props.active === "guides"}
              aria-current={props.active === "guides" ? "page" : undefined}
              data-kin-settings-section="guides"
              onClick={() => props.onOpen("guides")}
            >
              <BookOpenIcon />
              <span className="truncate">{m(KIN_GUIDE_COPY.helpAndGuides)}</span>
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
                  {kinSettingsShown(THIS_COMPUTER).map((item) => (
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
function KinSettingsTabs(props: {
  readonly hub: KinMenuEntry | undefined;
  readonly page: KinSettingsPage;
  readonly onOpen: (page: KinSettingsPage) => void;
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
              {m(KIN_SETTINGS_PAGE_TITLES[one])}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}

function KinSettingsPageBody(props: {
  readonly page: KinSettingsPage;
  readonly target: KinSettingsTarget;
}) {
  const { target } = props;
  // Each page is one component in its own file, so pages change without touching this one.
  switch (props.page) {
    case "profile":
      return <KinProfilePage {...target} />;
    case "notifications":
      return <KinSettingsNotifications {...target} />;
    case "appearance":
      return <KinAppearancePage {...target} />;
    case "team":
      return <KinTeamView key={target.orgId} {...target} />;
    case "agents":
      return <KinAgentsPage {...target} />;
    case "check-ins":
      return <KinCheckInsPage {...target} />;
    case "connections":
      return <KinConnectionsPage />;
    case "sections":
      return <KinSectionsPage target={target} />;
    case "deals":
      return <KinDealsPage {...target} />;
    case "memory":
      return <KinMemoryPage {...target} />;
    case "rules":
      return <KinRulesPage key={target.orgId} {...target} />;
    case "company":
      return <KinCompanyPage />;
    case "host":
      return <KinHostPage {...target} />;
    case "guides":
      return <KinGuidesPage {...target} />;
  }
}
