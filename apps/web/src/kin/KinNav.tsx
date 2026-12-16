import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import {
  kinPlaceSpace,
  kinSpaceDestinations,
  kinSpaceFolded,
  kinSpaceName,
  kinDestinationName,
  kinPrimarySpace,
  type KinDestination,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/kin/kinNavCopy";
import { KIN_LISTS_PLACE_NAME } from "@t3tools/client-runtime/kin/kinWork";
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
  kinNavRowOf,
  useKinNavDirectory,
  useKinNewSpaceAsk,
  type KinNavSpace,
} from "./kinNavSpaces";
import { KinNavBarMenu, KinNavPinMenu, useKinNavPins } from "./KinNavPins";
import { kinSpaceLucide } from "./kinSpaceIcon";
import { useKinTasksNeedsYou } from "./useKinSidebarAttention";
import { kinScheduled } from "./useKinScheduled";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSeesClients } from "./useKinOwnerLevel";
import { useKinDestinations } from "./useKinDestinations";
import { useKinListsReach, useKinNavLists } from "./useKinNavLists";
import { useKinShell } from "./useKinShell";
import type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";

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
  readonly menu?: ReactElement;
}

/**
 * Avalon Flow's sidebar: Chats and Files, then the Spaces the person pinned (their phone's bar),
 * every other Space they may open one click away, then the utilities. T3's coding threads are not
 * offered in Avalon Flow.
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
  const places = useKinDestinations(props);
  const unread = useAtomValue(kinInboxUnreadAtom(environmentId));
  // The same number as Tasks' Needs you heading, as the phone's dock badge reads it.
  const tasksNeedYou = useKinTasksNeedsYou(props);
  const shell = useKinShell(environmentId);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { spaces, bar, answered } = useKinNavDirectory(props);
  const seesClients = useKinSeesClients(environmentId);
  const destinations = kinSpaceDestinations(places.destinations, { spaces, bar }, seesClients);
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
  const pins = useKinNavPins(props, { destinations, shell, seesClients, spaces, bar });
  const rowOf = (tab: string) => kinNavRowOf(tab, clientsAs);
  const rows = [...primary, ...others];
  const titleOf = (tab: string) =>
    rows.find((row) => row.id === rowOf(tab))?.name ??
    pins.choices.find((choice) => choice.id === tab)?.title ??
    tab;
  const tabOf = (row: KinNavRow | undefined) =>
    row && pins.choices.find((choice) => rowOf(choice.id) === row.id)?.id;
  // A pinned row moves past its pinned neighbours; a row with no bar tab has nothing to pin.
  const withMenu = (row: KinNavRow, above?: KinNavRow, below?: KinNavRow): KinNavRow => {
    const tab = tabOf(row);
    if (tab === undefined) return row;
    return {
      ...row,
      menu: (
        <KinNavPinMenu
          name={row.name}
          tab={tab}
          pins={pins}
          titleOf={titleOf}
          above={tabOf(above)}
          below={tabOf(below)}
        />
      ),
    };
  };
  const pinnedIds = pins.pinned.map(rowOf);
  const pinnedRows = rows
    .filter((row) => pinnedIds.includes(row.id))
    .toSorted((a, b) => pinnedIds.indexOf(a.id) - pinnedIds.indexOf(b.id))
    .map((row, at, all) => withMenu(row, all[at - 1], all[at + 1]));
  const moreRows = rows.filter((row) => !pinnedIds.includes(row.id)).map((row) => withMenu(row));
  const archived = spaces.filter((space) => space.archived && ownRow(space)).map(listed);
  const top = (["chats", "files"] as const).filter((one) => destinations.includes(one)).map(place);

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
        {rows.length === 0 && archived.length === 0 ? null : (
          <div role="group" aria-labelledby={spacesHeading} className="flex flex-col gap-1">
            <div className="flex h-7 items-center gap-1 ps-2 pe-0.5">
              <h2
                id={spacesHeading}
                className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground"
              >
                {gt({ context: "sidebar heading over the work areas" })`Spaces`}
              </h2>
              <KinNavBarMenu pins={pins} />
              <KinNewSpaceButton {...props} onOpen={close} />
            </div>
            <SidebarMenu>
              {pinnedRows.map((row) => (
                <KinNavLink key={row.id} row={row} onClick={close} />
              ))}
              <KinNavFold
                name={gt({ context: "sidebar, the Spaces the person hasn't pinned" })`More spaces`}
                kind="more"
                rows={moreRows}
                start={answered ? !pins.customized : null}
                onClick={close}
              />
              <KinNavFold
                name={m(KIN_NAV_ARCHIVED_LABEL)}
                kind="archived"
                rows={archived}
                start={false}
                onClick={close}
              />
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

/**
 * A quiet row that opens to more rows, and stays open while one of them is on screen. `start` is
 * how it rests otherwise, null until known.
 */
function KinNavFold(props: {
  readonly name: string;
  readonly kind: "more" | "archived";
  readonly rows: ReadonlyArray<KinNavRow>;
  readonly start: boolean | null;
  readonly onClick: () => void;
}) {
  const active = props.rows.some((row) => row.active);
  // Held while the page stays on the same side of the fold; moving across follows it. Holding the
  // resting state too keeps a pin made from the open fold from snapping it shut.
  const [held, setHeld] = useState<{ readonly active: boolean; readonly open: boolean } | null>(
    null,
  );
  const fresh = held === null || held.active !== active;
  const open = fresh ? active || props.start === true : held.open;
  if (fresh && (props.start !== null || held !== null))
    setHeld(props.start === null ? null : { active, open });
  if (props.rows.length === 0) return null;
  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton
          aria-expanded={open}
          data-kin-nav-fold={props.kind}
          onClick={() => setHeld({ active, open: !open })}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          <span className="min-w-0 flex-1 truncate font-normal">{props.name}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open
        ? props.rows.map((row) => (
            <KinNavLink key={`${props.kind}:${row.id}`} row={row} onClick={props.onClick} />
          ))
        : null}
    </>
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
          <span
            className={cn(
              "flex shrink-0",
              row.menu &&
                "group-hover/menu-item:invisible group-has-[[data-popup-open]]/menu-item:invisible group-has-[[data-kin-space-menu]:focus-visible]/menu-item:invisible any-pointer-coarse:visible! any-pointer-coarse:me-6",
            )}
          >
            <Badge
              size="sm"
              variant={row.badge.urgent ? "error" : "default"}
              aria-label={row.badge.label}
            >
              {row.badge.text}
            </Badge>
          </span>
        )}
      </SidebarMenuButton>
      {row.menu}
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
  const { lists: navLists } = useKinNavLists(target, sections.length > 0);
  const names = new Map(navLists.map((def) => [def.list, def.name]));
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
            name: KIN_LISTS_PLACE_NAME,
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
