import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import {
  kinDestinationName,
  kinPrimaryLayout,
  kinPrimarySpace,
  type KinDestination,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import {
  BanknoteIcon,
  BriefcaseBusinessIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  ListChecksIcon,
  ListIcon,
  type LucideIcon,
  MessagesSquareIcon,
  SquareKanbanIcon,
} from "lucide-react";

import { Badge } from "../components/ui/badge";
import { SPACE_MANAGE } from "@t3tools/client-runtime/kin/react/kinTeamLayout";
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
import { useKinTasksNeedsYou } from "./useKinAttention";
import { kinScheduled } from "./useKinScheduled";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSeesClients } from "./useKinOwnerLevel";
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
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const current = kinListShownAt(pathname) === "kin" ? kinDestinationAt(pathname) : null;
  const spaces = useKinSpaces(props);
  const seesClients = useKinSeesClients(props.environmentId);
  const more = useKinNavMore(props, {
    spaces: spaces.filter((space) => space.archived || !kinPrimarySpace(space.id)),
    money: entries.some((entry) => entry.destination === "money"),
    pathname,
  });
  // A click holds only while the page stays on the same side of More; moving across follows it again.
  const [override, setOverride] = useState<{
    readonly active: boolean;
    readonly open: boolean;
  } | null>(null);
  if (override !== null && override.active !== more.active) setOverride(null);
  const expanded = override?.open ?? more.active;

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
            const layout = kinPrimaryLayout(spaces, destination, seesClients);
            return (
              <SidebarMenuItem key={destination}>
                <SidebarMenuButton
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  data-kin-destination={destination}
                  data-kin-space={layout ? destination : undefined}
                  onClick={close}
                  render={
                    <Link {...kinDestinationLink(destination, props, isMobile, pathname, layout)} />
                  }
                >
                  <Icon />
                  <span className="min-w-0 flex-1 truncate">
                    {layout?.customized ? layout.name : kinDestinationName(destination, shell)}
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
          {more.links.length === 0 ? null : (
            <SidebarMenuItem>
              <SidebarMenuButton
                aria-expanded={expanded}
                data-kin-nav-more=""
                onClick={() => setOverride({ active: more.active, open: !expanded })}
              >
                {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                <span className="min-w-0 flex-1 truncate">
                  {more.hasSpaces
                    ? gt`Spaces & more`
                    : gt({ context: "sidebar, unfolds the less used pages" })`More`}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {expanded
            ? more.links.map((link) => {
                const Icon = link.icon;
                return (
                  <SidebarMenuItem key={link.key}>
                    <SidebarMenuButton
                      isActive={link.active}
                      aria-current={link.active ? "page" : undefined}
                      {...link.data}
                      onClick={close}
                      render={<Link {...link.to} />}
                    >
                      <Icon />
                      <span className="min-w-0 flex-1 truncate">{link.name}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })
            : null}
        </SidebarMenu>
      </nav>
    </SidebarGroup>
  );
}

/**
 * The less used pages folded under More: the company's docked spaces, Scheduled for whoever may
 * read it, Lists for whoever reaches them, and the company's own lists shown as sections, in the
 * shell's order, each under the list's own name once it is read.
 */
function useKinNavMore(
  target: KinWorkTarget,
  input: {
    readonly money: boolean;
    readonly pathname: string;
    readonly spaces: ReturnType<typeof useKinSpaces>;
  },
) {
  const { environmentId, orgId } = target;
  const { pathname, spaces } = input;
  const m = useMessages();
  const scheduled = useAtomValue(kinScheduled.listRead.permissionAtom(environmentId));
  const lists = useKinListsReach(target, input.money);
  const shell = useKinShell(environmentId);
  const sections = kinListSections(shell).filter((section) => section.on);
  const read = useKinLists(target, { enabled: sections.length > 0 });
  const names = new Map(kinListsOf(read).map((def) => [def.list, def.name]));
  const openSpace = /^\/kin\/[^/]+\/[^/]+\/space\/([^/?#]+)/.exec(pathname)?.[1] ?? null;
  const openList = /^\/kin\/[^/]+\/[^/]+\/list\/([^/?#]+)/.exec(pathname)?.[1] ?? null;
  const links = [
    ...spaces.map((space) => ({
      key: `space:${space.id}`,
      icon: SquareKanbanIcon,
      name: space.archived ? space.name + " · " + m(SPACE_MANAGE.archived) : space.name,
      active: openSpace === space.id,
      data: { "data-kin-space": space.id },
      to: {
        to: "/kin/$environmentId/$orgId/space/$space",
        params: { environmentId, orgId, space: space.id },
      } as const,
    })),
    ...(scheduled
      ? [
          {
            key: "scheduled",
            icon: CalendarClockIcon,
            name: m(KIN_SCHEDULED.title),
            active: /^\/kin\/[^/]+\/[^/]+\/scheduled(?:$|[/?#])/.test(pathname),
            data: { "data-kin-page": "scheduled" },
            to: {
              to: "/kin/$environmentId/$orgId/scheduled",
              params: { environmentId, orgId },
            } as const,
          },
        ]
      : []),
    ...(lists
      ? [
          {
            key: "lists",
            icon: ListIcon,
            name: KIN_LISTS.title,
            active: /^\/kin\/[^/]+\/[^/]+\/lists(?:$|[/?#])/.test(pathname),
            data: { "data-kin-page": "lists" },
            to: {
              to: "/kin/$environmentId/$orgId/lists",
              params: { environmentId, orgId },
            } as const,
          },
        ]
      : []),
    ...sections.flatMap((section) => {
      const name = names.get(section.list);
      return name === undefined
        ? []
        : [
            {
              key: `list:${section.id}`,
              icon: ListIcon,
              name,
              active: openList === section.list,
              data: { "data-kin-list-section": section.list },
              to: {
                to: "/kin/$environmentId/$orgId/list/$list",
                params: { environmentId, orgId, list: section.list },
              } as const,
            },
          ];
    }),
  ];
  return { links, hasSpaces: spaces.length > 0, active: links.some((link) => link.active) };
}
