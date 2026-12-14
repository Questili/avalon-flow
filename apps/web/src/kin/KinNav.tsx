import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import {
  kinPlaceSpace,
  kinSpaceFolded,
  kinSpaceName,
  kinDestinationName,
  kinPrimarySpace,
  type KinDestination,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { type ReactElement, useId, useState } from "react";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  ListIcon,
  type LucideIcon,
  MessagesSquareIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { SPACE_MANAGE } from "@t3tools/client-runtime/kin/react/kinTeamLayout";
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
import {
  kinNavSpaceOrder,
  useKinNavDirectory,
  useKinNewSpaceAsk,
  type KinNavSpace,
} from "./kinNavSpaces";
import { kinSpaceLucide } from "./kinSpaceIcon";
import { useKinTasksNeedsYou } from "./useKinAttention";
import { kinScheduled } from "./useKinScheduled";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSeesClients } from "./useKinOwnerLevel";
import { useKinDestinations } from "./useKinPlaces";
import { kinListsOf, useKinLists, useKinListsReach } from "./useKinMoney";
import { useKinShell } from "./useKinShell";
import type { KinWorkTarget } from "./useKinWork";

const PLACE_ICON = { chats: MessagesSquareIcon, files: FolderIcon } as const;
// The row says which one is current; the router's own match would also mark `/kin` (Chats) on
// every page under it.
const ONLY_HERE = { exact: true, includeSearch: false } as const;

const badgeLabel = (destination: KinDestination, badge: string) =>
  destination === "chats" ? `${badge} unread` : `${badge} need you`;

interface KinNavRow {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly name: string;
  readonly active: boolean;
  readonly link: ReactElement;
  readonly data: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly badge?: { readonly text: string; readonly label: string; readonly urgent: boolean };
  readonly team?: boolean;
  readonly quiet?: boolean;
}

/**
 * Avalon Flow's sidebar: Chats and Files, then every Space the person may open under one heading,
 * then the utilities. T3's coding threads are not offered in Avalon Flow.
 */
export function KinNav() {
  const target = kinHostKeptTarget(useKinHost());
  if (target === null) return null;
  return <KinNavList environmentId={target.environmentId} orgId={target.orgId} />;
}

function KinNavList(props: KinWorkTarget) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const { destinations } = useKinDestinations(props);
  const unread = useAtomValue(kinInboxUnreadAtom(environmentId));
  // The same number as Tasks' Needs you heading, as the phone's dock badge reads it.
  const tasksNeedYou = useKinTasksNeedsYou(props);
  const shell = useKinShell(environmentId);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { spaces, bar } = useKinNavDirectory(props);
  const seesClients = useKinSeesClients(environmentId);
  const utilities = useKinNavUtilities(props, {
    money: destinations.includes("money"),
    pathname,
  });
  const current = kinListShownAt(pathname) === "kin" ? kinDestinationAt(pathname) : null;
  const openSpace = /^\/kin\/[^/]+\/[^/]+\/space\/([^/?#]+)/.exec(pathname)?.[1] ?? null;

  const place = (destination: "chats" | "files"): KinNavRow => {
    const badge = destination === "chats" ? kinAttentionBadge(unread) : null;
    return {
      id: destination,
      icon: PLACE_ICON[destination],
      name: kinDestinationName(destination, shell),
      active: current === destination,
      link: (
        <Link
          activeOptions={ONLY_HERE}
          {...kinDestinationLink(destination, props, isMobile, pathname)}
        />
      ),
      data: { "data-kin-destination": destination },
      ...(badge === null
        ? {}
        : { badge: { text: badge, label: badgeLabel(destination, badge), urgent: false } }),
    };
  };
  const needs = (count: number | undefined, destination: KinDestination = "tasks") => {
    const text = kinAttentionBadge(count ?? 0);
    return text === null
      ? {}
      : { badge: { text, label: badgeLabel(destination, text), urgent: true } };
  };
  const listed = (space: KinNavSpace): KinNavRow => ({
    id: space.id,
    icon: kinSpaceLucide(space.id, space.icon),
    name: kinSpaceName(space, shell),
    active: openSpace === space.id,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/kin/$environmentId/$orgId/space/$space"
        params={{ ...props, space: space.id }}
      />
    ),
    data: { "data-kin-space": space.id },
    ...needs(space.needsYou),
    ...(space.shared ? { team: true } : {}),
    ...(space.archived ? { quiet: true } : {}),
  });
  // An archived Space on screen is its own row's, never the place it was once the Space of.
  const archivedOnScreen = spaces.some((space) => space.archived && space.id === openSpace);

  const primary = destinations.flatMap((destination): KinNavRow[] => {
    if (kinPrimarySpace(destination) === null) return [];
    const opens = kinPlaceSpace(spaces, destination, seesClients);
    // Clients standing as the Projects Space is that Space's row, in Clients' place.
    if (opens !== null && opens.space !== destination) {
      const space = spaces.find((one) => one.id === opens.space);
      if (space !== undefined)
        return [
          {
            ...listed(space),
            active: openSpace === space.id || current === destination,
            link: (
              <Link
                activeOptions={ONLY_HERE}
                {...kinDestinationLink(destination, props, isMobile, pathname, space.id)}
              />
            ),
            data: { "data-kin-destination": destination, "data-kin-space": space.id },
          },
        ];
    }
    const space = spaces.find((one) => one.id === destination && !one.archived);
    return [
      {
        id: destination,
        icon: kinSpaceLucide(destination),
        name: opens?.name ?? kinDestinationName(destination, shell),
        active: current === destination && !archivedOnScreen,
        link: (
          <Link
            activeOptions={ONLY_HERE}
            {...kinDestinationLink(destination, props, isMobile, pathname, opens?.space ?? null)}
          />
        ),
        data: {
          "data-kin-destination": destination,
          "data-kin-space": opens?.space,
        },
        ...needs(
          destination === "tasks" ? (tasksNeedYou ?? 0) + (space?.needsYou ?? 0) : space?.needsYou,
          destination,
        ),
      },
    ];
  });
  const ownRow = (space: KinNavSpace) => !kinSpaceFolded(space, destinations, seesClients);
  const others = spaces
    .filter((space) => !space.archived && kinPrimarySpace(space.id) === null && ownRow(space))
    .map(listed);
  const clientsAs = destinations.includes("clients")
    ? kinPlaceSpace(spaces, "clients", seesClients)?.space
    : undefined;
  const spaceRows = kinNavSpaceOrder([...primary, ...others], bar, clientsAs);
  const archived = spaces.filter((space) => space.archived && ownRow(space)).map(listed);
  const top = (["chats", "files"] as const).filter((one) => destinations.includes(one)).map(place);

  const archivedActive = archived.some((row) => row.active);
  // A click holds only while the page stays on the same side of Archived; moving across follows it.
  const [override, setOverride] = useState<{
    readonly active: boolean;
    readonly open: boolean;
  } | null>(null);
  if (override !== null && override.active !== archivedActive) setOverride(null);
  const archivedOpen = override?.open ?? archivedActive;

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const spacesHeading = useId();
  return (
    <SidebarGroup>
      <nav aria-label="Avalon Flow" className="flex flex-col gap-2">
        <SidebarMenu>
          {top.map((row) => (
            <KinNavLink key={row.id} row={row} onClick={close} />
          ))}
        </SidebarMenu>
        {spaceRows.length === 0 && archived.length === 0 ? null : (
          <div role="group" aria-labelledby={spacesHeading} className="flex flex-col gap-1">
            <div className="flex h-7 items-center gap-1 ps-2 pe-0.5">
              <h2
                id={spacesHeading}
                className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground"
              >
                {gt({ context: "sidebar heading over the work areas" })`Spaces`}
              </h2>
              <KinNewSpaceButton {...props} onOpen={close} />
            </div>
            <SidebarMenu>
              {spaceRows.map((row) => (
                <KinNavLink key={row.id} row={row} onClick={close} />
              ))}
              {archived.length === 0 ? null : (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    aria-expanded={archivedOpen}
                    data-kin-nav-archived=""
                    onClick={() => setOverride({ active: archivedActive, open: !archivedOpen })}
                  >
                    {archivedOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    <span className="min-w-0 flex-1 truncate font-normal">
                      {m(SPACE_MANAGE.archived)}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {archivedOpen
                ? archived.map((row) => (
                    <KinNavLink key={`archived:${row.id}`} row={row} onClick={close} />
                  ))
                : null}
            </SidebarMenu>
          </div>
        )}
        {utilities.length === 0 ? null : (
          <>
            <Separator className="mx-2 w-auto!" />
            <SidebarMenu>
              {utilities.map((row) => (
                <KinNavLink key={row.id} row={row} onClick={close} />
              ))}
            </SidebarMenu>
          </>
        )}
      </nav>
    </SidebarGroup>
  );
}

function KinNavLink(props: { readonly row: KinNavRow; readonly onClick: () => void }) {
  const { row } = props;
  const gt = useGT();
  const Icon = row.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={row.active}
        aria-current={row.active ? "page" : undefined}
        {...row.data}
        onClick={props.onClick}
        render={row.link}
      >
        <Icon />
        <span className={cn("min-w-0 flex-1 truncate", row.quiet && "font-normal")}>
          {row.name}
        </span>
        {row.team ? (
          <span className="flex shrink-0 opacity-70">
            <UsersIcon aria-hidden className="size-3" />
            <span className="sr-only">{gt`, shared with the team`}</span>
          </span>
        ) : null}
        {row.badge === undefined ? null : (
          <Badge
            size="sm"
            variant={row.badge.urgent ? "error" : "default"}
            aria-label={row.badge.label}
          >
            {row.badge.text}
          </Badge>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Spaces' +: asks the person's Chief of staff for a new Space. Nothing is made here. */
function KinNewSpaceButton(props: KinWorkTarget & { readonly onOpen: () => void }) {
  const gt = useGT();
  const ask = useKinNewSpaceAsk(props);
  const [busy, setBusy] = useState(false);
  if (ask === null) return null;
  const label = gt`Ask your Chief of staff for a new Space`;
  const open = async () => {
    setBusy(true);
    const problem = await ask();
    setBusy(false);
    if (problem === null) props.onOpen();
    else toastManager.add({ type: "error", title: problem });
  };
  return (
    <SharedTooltipTrigger
      label={label}
      side="right"
      render={
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={label}
          data-kin-new-space=""
          disabled={busy}
          onClick={() => void open()}
        />
      }
    >
      <PlusIcon />
    </SharedTooltipTrigger>
  );
}

/**
 * The utilities under the Spaces: Scheduled for whoever may read it, Lists for whoever reaches
 * them, and the company's own lists shown as sections, in the shell's order, each under the list's
 * own name once it is read.
 */
function useKinNavUtilities(
  target: KinWorkTarget,
  input: { readonly money: boolean; readonly pathname: string },
): ReadonlyArray<KinNavRow> {
  const { environmentId, orgId } = target;
  const { pathname } = input;
  const scheduled = useAtomValue(kinScheduled.listRead.permissionAtom(environmentId));
  const lists = useKinListsReach(target, input.money);
  const shell = useKinShell(environmentId);
  const sections = kinListSections(shell).filter((section) => section.on);
  const read = useKinLists(target, { enabled: sections.length > 0 });
  const names = new Map(kinListsOf(read).map((def) => [def.list, def.name]));
  const openList = /^\/kin\/[^/]+\/[^/]+\/list\/([^/?#]+)/.exec(pathname)?.[1] ?? null;
  const m = useMessages();
  return [
    ...(scheduled
      ? [
          {
            id: "scheduled",
            icon: CalendarClockIcon,
            name: m(KIN_SCHEDULED.title),
            active: /^\/kin\/[^/]+\/[^/]+\/scheduled(?:$|[/?#])/.test(pathname),
            data: { "data-kin-page": "scheduled" },
            link: (
              <Link
                activeOptions={ONLY_HERE}
                to="/kin/$environmentId/$orgId/scheduled"
                params={{ environmentId, orgId }}
              />
            ),
            quiet: true,
          } satisfies KinNavRow,
        ]
      : []),
    ...(lists
      ? [
          {
            id: "lists",
            icon: ListIcon,
            name: KIN_LISTS.title,
            active: /^\/kin\/[^/]+\/[^/]+\/lists(?:$|[/?#])/.test(pathname),
            data: { "data-kin-page": "lists" },
            link: (
              <Link
                activeOptions={ONLY_HERE}
                to="/kin/$environmentId/$orgId/lists"
                params={{ environmentId, orgId }}
              />
            ),
            quiet: true,
          } satisfies KinNavRow,
        ]
      : []),
    ...sections.flatMap((section): KinNavRow[] => {
      const name = names.get(section.list);
      return name === undefined
        ? []
        : [
            {
              id: `list:${section.id}`,
              icon: ListIcon,
              name,
              active: openList === section.list,
              data: { "data-kin-list-section": section.list },
              link: (
                <Link
                  activeOptions={ONLY_HERE}
                  to="/kin/$environmentId/$orgId/list/$list"
                  params={{ environmentId, orgId, list: section.list }}
                />
              ),
              quiet: true,
            },
          ];
    }),
  ];
}
