import { avalonHostLink, type AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  avalonSettingsAddressed,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { Navigate, useLocation, useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AppRouteModalClose } from "../components/AppRouteModal";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { AvalonConnectServer } from "./AvalonConnectServer";
import { AvalonConnectionsSettings } from "./AvalonConnections";
import { AvalonSettingsNotifications } from "./settings/AvalonNotificationsPage";
import { useAvalonProfiles } from "./avalonPictures";
import { avalonSettingsPageHolding } from "./avalonSettingsHolding";
import {
  avalonMovedSettingsSearch,
  avalonSettingsAtIn,
  openAvalonSettings,
  useAvalonSettingLanding,
  useAvalonSettingsSubpage,
} from "./avalonSettingsAddress";
import { AvalonScreenBoundary } from "./AvalonScreenBoundary";
import { AvalonTeamView } from "./AvalonTeamView";
import { AvalonGateView } from "./AvalonWorkParts";
import { avalonHostKeptTarget, useAvalonGate, useAvalonHost } from "./useAvalonHost";
import { useAvalonMe } from "./useAvalonMe";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import {
  AVALON_SETTINGS_PAGE_GRANT,
  AVALON_THIS_COMPUTER_GRANT,
  useAvalonSettingsReach,
} from "./useAvalonSettingsReach";
import type { AvalonSettingsRow } from "./useAvalonSettingsRows";
import { AvalonAgentsPage } from "./settings/AvalonAgentsPage";
import { AvalonAppearancePage } from "./settings/AvalonAppearancePage";
import {
  AvalonAboutPanel,
  AvalonAccessPanel,
  AvalonAiAccountsPanel,
  AvalonMaintenancePanel,
  AvalonUsagePanel,
} from "./settings/AvalonComputerPanels";
import { AvalonCompanyPage } from "./settings/AvalonCompanyPage";
import { AvalonDevicesPage } from "./settings/AvalonDevicesPage";
import { AvalonGuidesPage } from "./settings/AvalonGuidesPage";
import { AvalonHostPage } from "./settings/AvalonHostPage";
import { AvalonMemoryPage } from "./settings/AvalonMemoryPage";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoading,
  AvalonSettingsPage as AvalonSettingsLayout,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonSettingsMenu } from "./settings/AvalonSettingsMenu";
import { AvalonRulesPage } from "./settings/AvalonRulesPage";
import { AvalonProfilePage } from "./settings/AvalonProfilePage";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalFrame,
} from "./settings/AvalonSettingsModalFrame";
import { AvalonSettingsTrail } from "./settings/AvalonSettingsSubpage";
import type { AvalonSettingsTarget } from "./settings/avalonSettingsTarget";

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
  const offlinePage = useAvalonOfflinePage();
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
        <AvalonSettingsSection title={m(offlinePage.title)}>
          <AvalonSettingsEmpty>{m(offlinePage.detail)}</AvalonSettingsEmpty>
        </AvalonSettingsSection>
      ) : (
        <AvalonConnectServer />
      )}
    </AvalonSettingsLayout>
  );
}

/**
 * The menu lists each page this person may open under You, Company, Agents, System and This
 * computer. Wide, it sits beside the open page; narrow, it is the
 * first screen and each page opens over it.
 */
function AvalonSettingsModal(props: {
  readonly target: AvalonSettingsTarget;
  readonly section: string;
}) {
  const { target } = props;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const reach = useAvalonSettingsReach();
  const atIndex = props.section === "";
  const at = useLocation({ select: (location) => avalonSettingsAtIn(location.searchStr) });
  const addressed = avalonSettingsAddressed(props.section, reach.groups);
  // An older address names the page a setting has since left: it opens where the setting is now.
  const holding = at === "" ? addressed.page : avalonSettingsPageHolding(addressed.page, at);
  const moved = holding !== addressed.page && reach.pages.has(holding);
  const { page, held } = moved ? { page: holding, held: true } : addressed;
  // Each setting a search finds draws its page afresh, so one found from a drill-in inside the same
  // page, or found twice, still opens at its row.
  const [visit, setVisit] = useState({ at, count: 0 });
  if (at !== visit.at) setVisit({ at, count: at === "" ? visit.count : visit.count + 1 });
  const { open } = useAvalonSettingsSubpage();
  const backTo = useLocation({
    select: (location) => location.state.avalonSettingsBackTo ?? null,
  });
  // A list holds only its items, so what is open is added to the trail's own list.
  const [heading, setHeading] = useState<HTMLElement | null>(null);
  // A page found by name, until its own name is on screen to take focus.
  const found = useRef<AvalonSettingsPage | null>(null);
  const focusFound = () => {
    if (found.current !== page || atIndex || open !== "" || heading === null) return;
    found.current = null;
    heading.focus({ preventScroll: true });
  };
  // Narrow, the page is hidden until the address has changed, and nothing hidden takes focus.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus is the DOM's, moved once the route has committed
  useEffect(focusFound);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the address keeps the page once the landing takes the setting off it
  useEffect(() => {
    if (moved) openAvalonSettings(router.history, page, { at });
  }, [at, moved, page, router]);
  const show = (section: AvalonSettingsPage | "") => {
    found.current = null;
    openAvalonSettings(router.history, section);
  };
  const openFound = (row: AvalonSettingsRow) => {
    found.current = null;
    void row.run();
    if (row.opens.target === at) setVisit({ at, count: visit.count + 1 });
    if (row.opens.target !== undefined || row.opens.open !== undefined) return;
    found.current = row.opens.page;
    focusFound();
  };
  const landing = useAvalonSettingLanding();
  const [backSlot, setBackSlot] = useState<HTMLElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  return (
    <div className="relative flex min-h-0 flex-1">
      <nav
        aria-label="Settings sections"
        className={cn(
          "flex w-64 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-full max-md:border-e-0",
          atIndex ? null : "max-md:hidden",
        )}
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2 md:hidden">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{AVALON_SETTINGS_TITLE}</h1>
          <AppRouteModalClose />
        </header>
        <AvalonSettingsMenu
          target={target}
          reach={reach}
          active={held ? page : null}
          onOpen={show}
          onFound={openFound}
        />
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
          {backTo !== null && open === "" ? (
            <Button
              size="icon-sm"
              variant="ghost"
              data-avalon-settings-back
              aria-label={gt`Back to ${{ place: backTo }}`}
              onClick={() => router.history.back()}
            >
              <ArrowLeftIcon />
            </Button>
          ) : null}
          <span ref={setBackSlot} className="contents" />
          <WorkspaceBreadcrumb ariaLabel={AVALON_SETTINGS_TITLE}>
            <WorkspaceBreadcrumbItem>
              <span className="truncate">{AVALON_SETTINGS_TITLE}</span>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h2 ref={setHeading} tabIndex={-1} className="truncate outline-none">
                {m(AVALON_SETTINGS_PAGE_TITLES[page])}
              </h2>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="ms-auto flex shrink-0 items-center">
            <AppRouteModalClose />
          </div>
        </header>
        <div
          key={visit.count}
          ref={(node) => {
            setScroller(node);
            return landing(node);
          }}
          className={cn(
            // A stable gutter, so a page tall enough to scroll keeps its column where the rest have it.
            "flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]",
            // The app's own panels scroll themselves, up to the modal's edge.
            "has-[[data-avalon-panel]]:overflow-hidden has-[[data-avalon-panel]]:[scrollbar-gutter:auto]",
            AVALON_FOUND_MARK,
            AVALON_SEGMENTED_CONTRAST,
          )}
        >
          <AvalonSettingsTrail
            value={{ back: backSlot, trail: heading?.closest("ol") ?? null, scroller }}
          >
            {/* Keyed by the host too: every host calls its company the same, and what was typed
                for one must never be saved to another that takes over. */}
            {held ? (
              <AvalonScreenBoundary key={`${target.environmentId}:${target.orgId}:${page}`}>
                <AvalonSettingsPageBody page={page} target={target} />
              </AvalonScreenBoundary>
            ) : (
              <AvalonSettingsKept page={page} target={target} />
            )}
          </AvalonSettingsTrail>
        </div>
      </div>
    </div>
  );
}

/** A page this person can't open, once the host has said so: who to ask, never another page. */
function AvalonSettingsKept(props: {
  readonly page: AvalonSettingsPage;
  readonly target: AvalonSettingsTarget;
}) {
  const { environmentId, orgId } = props.target;
  const gt = useGT();
  const m = useMessages();
  const grant = AVALON_SETTINGS_PAGE_GRANT[props.page as keyof typeof AVALON_SETTINGS_PAGE_GRANT];
  const gate = useAvalonGate(grant.permissionStateAtom(environmentId), environmentId);
  const computer = grant === AVALON_THIS_COMPUTER_GRANT;
  const me = useAvalonMe(environmentId, orgId);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const people = Option.getOrNull(AsyncResult.value(useAvalonProfiles(environmentId, orgId)));
  const owner = people?.profiles.find((one) => one.personId === people.ownerPersonId);
  const page = m(AVALON_SETTINGS_PAGE_TITLES[props.page]);
  // Whoever runs the company is short of nothing but what this device was signed in with.
  // This computer's pages come with the computer, which the owner has and a co-owner may not.
  const runs = (!computer && ownerLevel) || (owner !== undefined && owner.personId === me);
  return (
    <AvalonGateView
      // The menu has already left the page out, so a grant that says otherwise never opens it here.
      gate={(computer && isChatOnlySession() ? null : gate) ?? "refused"}
      label={page}
      refused={
        runs
          ? {
              title: gt`This device can't open ${{ page }}`,
              detail: gt`Your sign-in here doesn't cover it. Open it on another of your devices.`,
            }
          : {
              title: gt`You don't have access to ${{ page }}`,
              detail:
                owner === undefined
                  ? gt`Only someone who runs the company can open this.`
                  : gt`${{ owner: owner.displayName }} runs the company. Ask them if you need something here.`,
            }
      }
    />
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
    case "devices":
      return <AvalonDevicesPage {...target} />;
    case "notifications":
      return <AvalonSettingsNotifications {...target} />;
    case "appearance":
      return <AvalonAppearancePage {...target} />;
    case "team":
      return <AvalonTeamView {...target} />;
    case "agents":
      return <AvalonAgentsPage {...target} />;
    case "connections":
      return <AvalonConnectionsSettings />;
    case "memory":
      return <AvalonMemoryPage {...target} />;
    case "rules":
      return <AvalonRulesPage {...target} />;
    case "company":
      return <AvalonCompanyPage />;
    case "host":
      return <AvalonHostPage {...target} />;
    case "guides":
      return <AvalonGuidesPage {...target} />;
    case "providers":
      return <AvalonAiAccountsPanel {...target} />;
    case "access":
      return <AvalonAccessPanel {...target} />;
    case "maintenance":
      return <AvalonMaintenancePanel {...target} />;
    case "about":
      return <AvalonAboutPanel {...target} />;
    case "usage":
      return <AvalonUsagePanel {...target} />;
  }
}
