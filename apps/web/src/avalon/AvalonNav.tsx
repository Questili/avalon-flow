import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_WAITING_TITLE } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonPlaceSpace,
  avalonSpaceDestinations,
  avalonSpaceFolded,
  avalonSpaceName,
  avalonDestinationName,
  avalonPrimarySpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { type ReactElement, useId, useState } from "react";
import {
  BellIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  type LucideIcon,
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
  avalonDestinationAt,
  avalonDestinationLink,
  avalonInboxWaitingCountAtom,
  avalonListShownAt,
} from "./avalonListSwitch";
import {
  avalonNavRowOf,
  useAvalonNavDirectory,
  useAvalonNewSpaceAsk,
  type AvalonNavSpace,
} from "./avalonNavSpaces";
import { AvalonNavBarMenu, AvalonNavPinMenu, useAvalonNavPins } from "./AvalonNavPins";
import { avalonSpaceLucide } from "./avalonSpaceIcon";
import { useAvalonTasksNeedsYou } from "./useAvalonSidebarAttention";
import { avalonScheduled } from "./useAvalonScheduled";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonSeesClients } from "./useAvalonOwnerLevel";
import { useAvalonDestinations } from "./useAvalonDestinations";
import { useAvalonShell } from "./useAvalonShell";
import type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";

// The row says which one is current; the router's own match would also mark `/avalon` (Chats) on
// every page under it.
const ONLY_HERE = { exact: true, includeSearch: false } as const;
const DIRECT_SPACES_LIMIT = 5;

const needsBadgeLabel = (badge: string) => `${badge} need you`;

interface AvalonNavRow {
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
 * Avalon Flow's sidebar: Waiting on you and Files, then the Spaces in one flat list (pinned first,
 * first five shown directly and any remainder under More spaces), then the utilities. T3's coding
 * threads are not offered in Avalon Flow.
 */
export function AvalonNav() {
  const target = avalonHostKeptTarget(useAvalonHost());
  if (target === null) return null;
  return <AvalonNavList environmentId={target.environmentId} orgId={target.orgId} />;
}

function AvalonNavList(props: AvalonWorkTarget) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const places = useAvalonDestinations(props);
  const waitingCount = useAtomValue(avalonInboxWaitingCountAtom(environmentId));
  // The same number as Tasks' Needs you heading, as the phone's dock badge reads it.
  const tasksNeedYou = useAvalonTasksNeedsYou(props);
  const shell = useAvalonShell(environmentId);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { spaces, bar } = useAvalonNavDirectory(props);
  const seesClients = useAvalonSeesClients(environmentId);
  const destinations = avalonSpaceDestinations(places.destinations, { spaces, bar }, seesClients);
  const utilities = useAvalonNavUtilities(props, { pathname });
  const current = avalonListShownAt(pathname) === "avalon" ? avalonDestinationAt(pathname) : null;
  const openSpace = /^\/avalon\/[^/]+\/[^/]+\/space\/([^/?#]+)/.exec(pathname)?.[1] ?? null;

  const waitingBadge = avalonAttentionBadge(waitingCount);
  const waitingRow: AvalonNavRow = {
    id: "waiting",
    icon: BellIcon,
    name: AVALON_WAITING_TITLE,
    active: /^\/avalon\/[^/]+\/[^/]+\/waiting(?:$|[/?#])/.test(pathname),
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId/waiting"
        params={{ environmentId, orgId: props.orgId }}
      />
    ),
    data: { "data-avalon-page": "waiting" },
    ...(waitingBadge === null
      ? {}
      : {
          badge: {
            text: waitingBadge,
            label: gt`${{ count: waitingBadge }} waiting on you`,
            urgent: true,
          },
        }),
  };
  const filesRow: AvalonNavRow = {
    id: "files",
    icon: FolderIcon,
    name: avalonDestinationName("files", shell),
    active: current === "files",
    link: (
      <Link
        activeOptions={ONLY_HERE}
        {...avalonDestinationLink("files", props, isMobile, pathname)}
      />
    ),
    data: { "data-avalon-destination": "files" },
  };
  const needs = (count: number | undefined) => {
    const text = avalonAttentionBadge(count ?? 0);
    return text === null ? {} : { badge: { text, label: needsBadgeLabel(text), urgent: true } };
  };
  const listed = (space: AvalonNavSpace): AvalonNavRow => ({
    id: space.id,
    icon: avalonSpaceLucide(space.id, space.icon),
    name: avalonSpaceName(space, shell),
    active: openSpace === space.id,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId/space/$space"
        params={{ ...props, space: space.id }}
      />
    ),
    data: { "data-avalon-space": space.id },
    ...(space.shared ? { team: true } : {}),
    ...(space.archived ? { quiet: true } : {}),
  });
  // An archived Space on screen is its own row's, never the place it was once the Space of.
  const archivedOnScreen = spaces.some((space) => space.archived && space.id === openSpace);

  const primary = destinations.flatMap((destination): AvalonNavRow[] => {
    if (avalonPrimarySpace(destination) === null) return [];
    const opens = avalonPlaceSpace(spaces, destination, seesClients);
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
                {...avalonDestinationLink(destination, props, isMobile, pathname, space.id)}
              />
            ),
            data: { "data-avalon-destination": destination, "data-avalon-space": space.id },
          },
        ];
    }
    return [
      {
        id: destination,
        icon: avalonSpaceLucide(destination),
        name: opens?.name ?? avalonDestinationName(destination, shell),
        active: current === destination && !archivedOnScreen,
        link: (
          <Link
            activeOptions={ONLY_HERE}
            {...avalonDestinationLink(destination, props, isMobile, pathname, opens?.space ?? null)}
          />
        ),
        data: {
          "data-avalon-destination": destination,
          "data-avalon-space": opens?.space,
        },
        ...needs(destination === "tasks" ? (tasksNeedYou ?? 0) : 0),
      },
    ];
  });
  const ownRow = (space: AvalonNavSpace) => !avalonSpaceFolded(space, destinations, seesClients);
  const others = spaces
    .filter((space) => !space.archived && avalonPrimarySpace(space.id) === null && ownRow(space))
    .map(listed);
  const clientsAs = destinations.includes("clients")
    ? avalonPlaceSpace(spaces, "clients", seesClients)?.space
    : undefined;
  const pins = useAvalonNavPins(props, { destinations, shell, seesClients, spaces, bar });
  const rowOf = (tab: string) => avalonNavRowOf(tab, clientsAs);
  const rows = [...primary, ...others];
  const titleOf = (tab: string) =>
    rows.find((row) => row.id === rowOf(tab))?.name ??
    pins.choices.find((choice) => choice.id === tab)?.title ??
    tab;
  const tabOf = (row: AvalonNavRow | undefined) =>
    row && pins.choices.find((choice) => rowOf(choice.id) === row.id)?.id;
  // A pinned row moves past its pinned neighbours; a row with no bar tab has nothing to pin.
  const withMenu = (
    row: AvalonNavRow,
    above?: AvalonNavRow,
    below?: AvalonNavRow,
  ): AvalonNavRow => {
    const tab = tabOf(row);
    if (tab === undefined) return row;
    return {
      ...row,
      menu: (
        <AvalonNavPinMenu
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
  const unpinnedRows = rows
    .filter((row) => !pinnedIds.includes(row.id))
    .map((row) => withMenu(row));
  const orderedSpaces = [...pinnedRows, ...unpinnedRows];
  const directSpaces = orderedSpaces.slice(0, DIRECT_SPACES_LIMIT);
  const overflowSpaces = orderedSpaces.slice(DIRECT_SPACES_LIMIT);
  const archived = spaces.filter((space) => space.archived && ownRow(space)).map(listed);
  const top = [waitingRow, ...(destinations.includes("files") ? [filesRow] : [])];

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const spacesHeading = useId();
  return (
    <SidebarGroup>
      <nav aria-label="Avalon Flow" className="flex flex-col gap-2">
        <SidebarMenu>
          {top.map((row) => (
            <AvalonNavLink key={row.id} row={row} onClick={close} />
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
              <AvalonNavBarMenu pins={pins} />
              <AvalonNewSpaceButton {...props} onOpen={close} />
            </div>
            <SidebarMenu>
              {directSpaces.map((row) => (
                <AvalonNavLink key={row.id} row={row} onClick={close} />
              ))}
              {overflowSpaces.length === 0 ? null : (
                <AvalonNavFold
                  name={gt({
                    context: "sidebar, additional Spaces beyond the first five",
                  })`More spaces`}
                  kind="more"
                  rows={overflowSpaces}
                  start={false}
                  onClick={close}
                />
              )}
              <AvalonNavFold
                name={m(AVALON_NAV_ARCHIVED_LABEL)}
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
                <AvalonNavLink key={row.id} row={row} onClick={close} />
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
function AvalonNavFold(props: {
  readonly name: string;
  readonly kind: "more" | "archived";
  readonly rows: ReadonlyArray<AvalonNavRow>;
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
          data-avalon-nav-fold={props.kind}
          onClick={() => setHeld({ active, open: !open })}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          <span className="min-w-0 flex-1 truncate font-normal">{props.name}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open
        ? props.rows.map((row) => (
            <AvalonNavLink key={`${props.kind}:${row.id}`} row={row} onClick={props.onClick} />
          ))
        : null}
    </>
  );
}

function AvalonNavLink(props: { readonly row: AvalonNavRow; readonly onClick: () => void }) {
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
                "group-hover/menu-item:invisible group-has-[[data-popup-open]]/menu-item:invisible group-has-[[data-avalon-space-menu]:focus-visible]/menu-item:invisible any-pointer-coarse:visible! any-pointer-coarse:me-6",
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
function AvalonNewSpaceButton(props: AvalonWorkTarget & { readonly onOpen: () => void }) {
  const gt = useGT();
  const ask = useAvalonNewSpaceAsk(props);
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
          data-avalon-new-space=""
          disabled={busy}
          onClick={() => void open()}
        />
      }
    >
      <PlusIcon />
    </SharedTooltipTrigger>
  );
}

/** The utilities under the Spaces: Scheduled for whoever may read it. */
function useAvalonNavUtilities(
  target: AvalonWorkTarget,
  input: { readonly pathname: string },
): ReadonlyArray<AvalonNavRow> {
  const { environmentId, orgId } = target;
  const { pathname } = input;
  const scheduled = useAtomValue(avalonScheduled.listRead.permissionAtom(environmentId));
  const m = useMessages();
  return scheduled
    ? [
        {
          id: "scheduled",
          icon: CalendarClockIcon,
          name: m(AVALON_SCHEDULED.title),
          active: /^\/avalon\/[^/]+\/[^/]+\/scheduled(?:$|[/?#])/.test(pathname),
          data: { "data-avalon-page": "scheduled" },
          link: (
            <Link
              activeOptions={ONLY_HERE}
              to="/avalon/$environmentId/$orgId/scheduled"
              params={{ environmentId, orgId }}
            />
          ),
          quiet: true,
        },
      ]
    : [];
}
