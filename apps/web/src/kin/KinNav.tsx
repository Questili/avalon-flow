import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { kinDestinationName, type KinDestination } from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import { Link, useLocation } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  BanknoteIcon,
  BriefcaseBusinessIcon,
  CalendarClockIcon,
  FolderIcon,
  ListChecksIcon,
  ListIcon,
  type LucideIcon,
  MessagesSquareIcon,
  SquareKanbanIcon,
} from "lucide-react";

import { Badge } from "../components/ui/badge";
import { useKinSpaces } from "./useKinSpace";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../components/ui/sidebar";
import {
  kinDestinationAt,
  kinDestinationLink,
  kinInboxUnreadAtom,
  kinListShownAt,
} from "./kinListSwitch";
import { kinLoadOnIntent } from "./kinNextCode";
import {
  KinDealPage,
  KinFilesPage,
  KinMoneyActions,
  KinWorkClientsList,
  KinWorkListPage,
  KinWorkMoney,
  KinWorkProjectsTab,
} from "./kinPlacePanels";
import { useKinTasksNeedsYou } from "./useKinAttention";
import { kinScheduled } from "./useKinScheduled";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinDestinations } from "./useKinPlaces";
import { kinListsOf, useKinLists, useKinListsReach } from "./useKinMoney";
import { useKinShell } from "./useKinShell";
import type { KinWorkTarget } from "./useKinWork";

const ICON: Record<KinDestination, LucideIcon> = {
  chats: MessagesSquareIcon,
  tasks: ListChecksIcon,
  money: BanknoteIcon,
  clients: BriefcaseBusinessIcon,
  files: FolderIcon,
};

const DESTINATION_LOADERS: Partial<Record<KinDestination, () => Promise<unknown>>> = {
  money: () => Promise.all([KinWorkMoney.load(), KinMoneyActions.load()]),
  clients: () => Promise.all([KinWorkClientsList.load(), KinWorkProjectsTab.load()]),
  files: () => KinFilesPage.load(),
};

const loadWorkListPage = () => KinWorkListPage.load();
const loadDealPage = () => KinDealPage.load();

interface KinNavEntry {
  readonly destination: KinDestination;
  readonly badge: string | null;
}

/** The destinations this person has, in the phone's order, each with the phone's badge. */
function useKinNavEntries(target: KinWorkTarget): ReadonlyArray<KinNavEntry> {
  const { destinations } = useKinDestinations(target);
  const unread = useAtomValue(kinInboxUnreadAtom(target.environmentId));
  // The same number as Tasks' Needs you heading, as the phone's dock badge reads it.
  const needsYou = useKinTasksNeedsYou(target);
  return destinations.map((destination) => ({
    destination,
    badge:
      destination === "chats"
        ? kinAttentionBadge(unread)
        : destination === "tasks"
          ? kinAttentionBadge(needsYou ?? 0)
          : null,
  }));
}

const badgeLabel = (destination: KinDestination, badge: string) =>
  destination === "chats" ? `${badge} unread` : `${badge} need you`;

/** Kin's five destinations at the top of the sidebar. T3's coding threads are not offered in Kin. */
export function KinNav() {
  const target = kinHostKeptTarget(useKinHost());
  if (target === null) return null;
  return <KinNavList environmentId={target.environmentId} orgId={target.orgId} />;
}

function KinNavList(props: KinWorkTarget) {
  const entries = useKinNavEntries(props);
  const shell = useKinShell(props.environmentId);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const current = kinListShownAt(pathname) === "kin" ? kinDestinationAt(pathname) : null;

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarGroup>
      <nav aria-label="Avalon Flow" className="flex flex-col gap-2">
        <SidebarMenu>
          {entries.map(({ destination, badge }) => {
            const Icon = ICON[destination];
            const active = current === destination;
            const loadDestination = DESTINATION_LOADERS[destination];
            const warmDestination =
              loadDestination === undefined ? undefined : () => kinLoadOnIntent(loadDestination);
            return (
              <SidebarMenuItem key={destination}>
                <SidebarMenuButton
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  data-kin-destination={destination}
                  onPointerEnter={warmDestination}
                  onFocus={warmDestination}
                  onClick={close}
                  render={<Link {...kinDestinationLink(destination, props, isMobile, pathname)} />}
                >
                  <Icon />
                  <span className="min-w-0 flex-1 truncate">
                    {kinDestinationName(destination, shell)}
                  </span>
                  {badge === null ? null : (
                    <Badge
                      size="sm"
                      variant={destination === "tasks" ? "error" : "default"}
                      aria-label={badgeLabel(destination, badge)}
                    >
                      {badge}
                    </Badge>
                  )}
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
          <KinNavSpaces {...props} pathname={pathname} onOpen={close} />
          <KinNavScheduled {...props} pathname={pathname} onOpen={close} />
          <KinNavLists
            {...props}
            money={entries.some((entry) => entry.destination === "money")}
            pathname={pathname}
            onOpen={close}
          />
          <KinNavListSections {...props} pathname={pathname} onOpen={close} />
        </SidebarMenu>
      </nav>
    </SidebarGroup>
  );
}

/** The company's spaces this person can open, each under the name its definition gives it. */
function KinNavSpaces(
  props: KinWorkTarget & { readonly pathname: string; readonly onOpen: () => void },
) {
  const spaces = useKinSpaces(props);
  const open = /^\/kin\/[^/]+\/[^/]+\/space\/([^/?#]+)/.exec(props.pathname)?.[1] ?? null;
  return spaces
    .filter((space) => space.dock)
    .map((space) => {
      const active = open === space.id;
      return (
        <SidebarMenuItem key={space.id}>
          <SidebarMenuButton
            isActive={active}
            aria-current={active ? "page" : undefined}
            data-kin-space={space.id}
            onPointerEnter={() => kinLoadOnIntent(loadDealPage)}
            onFocus={() => kinLoadOnIntent(loadDealPage)}
            onClick={props.onOpen}
            render={
              <Link
                to="/kin/$environmentId/$orgId/space/$space"
                params={{ environmentId: props.environmentId, orgId: props.orgId, space: space.id }}
              />
            }
          >
            <SquareKanbanIcon />
            <span className="min-w-0 flex-1 truncate">{space.name}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      );
    });
}

/** Scheduled, for anyone whose session may read it: reminders and repeating runs set in chat. */
function KinNavScheduled(
  props: KinWorkTarget & { readonly pathname: string; readonly onOpen: () => void },
) {
  const m = useMessages();
  const can = useAtomValue(kinScheduled.listRead.permissionAtom(props.environmentId));
  if (!can) return null;
  const active = /^\/kin\/[^/]+\/[^/]+\/scheduled(?:$|[/?#])/.test(props.pathname);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "page" : undefined}
        data-kin-destination="scheduled"
        onClick={props.onOpen}
        render={
          <Link
            to="/kin/$environmentId/$orgId/scheduled"
            params={{ environmentId: props.environmentId, orgId: props.orgId }}
          />
        }
      >
        <CalendarClockIcon />
        <span className="min-w-0 flex-1 truncate">{m(KIN_SCHEDULED.title)}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Lists: every list the company keeps, for whoever may read them. */
function KinNavLists(
  props: KinWorkTarget & {
    readonly money: boolean;
    readonly pathname: string;
    readonly onOpen: () => void;
  },
) {
  const reach = useKinListsReach(props, props.money);
  if (!reach) return null;
  const active = /^\/kin\/[^/]+\/[^/]+\/lists(?:$|[/?#])/.test(props.pathname);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "page" : undefined}
        data-kin-page="lists"
        onPointerEnter={() => kinLoadOnIntent(loadWorkListPage)}
        onFocus={() => kinLoadOnIntent(loadWorkListPage)}
        onClick={props.onOpen}
        render={
          <Link
            to="/kin/$environmentId/$orgId/lists"
            params={{ environmentId: props.environmentId, orgId: props.orgId }}
          />
        }
      >
        <ListIcon />
        <span className="min-w-0 flex-1 truncate">{KIN_LISTS.title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The company's own lists shown as sections, after Kin's, in the shell's order: those that are on
 * and that the host says this person reaches, each under the list's own name once it is read.
 */
function KinNavListSections(
  props: KinWorkTarget & { readonly pathname: string; readonly onOpen: () => void },
) {
  const shell = useKinShell(props.environmentId);
  const sections = kinListSections(shell).filter((section) => section.on);
  const lists = useKinLists(props, { enabled: sections.length > 0 });
  const names = new Map(kinListsOf(lists).map((def) => [def.list, def.name]));
  const open = /^\/kin\/[^/]+\/[^/]+\/list\/([^/?#]+)/.exec(props.pathname)?.[1] ?? null;
  return sections.map((section) => {
    const name = names.get(section.list);
    if (name === undefined) return null;
    const active = open === section.list;
    return (
      <SidebarMenuItem key={section.id}>
        <SidebarMenuButton
          isActive={active}
          aria-current={active ? "page" : undefined}
          data-kin-list-section={section.list}
          onPointerEnter={() => kinLoadOnIntent(loadWorkListPage)}
          onFocus={() => kinLoadOnIntent(loadWorkListPage)}
          onClick={props.onOpen}
          render={
            <Link
              to="/kin/$environmentId/$orgId/list/$list"
              params={{
                environmentId: props.environmentId,
                orgId: props.orgId,
                list: section.list,
              }}
            />
          }
        >
          <ListIcon />
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  });
}
