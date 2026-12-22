import { useAtomValue } from "@effect/atom-react";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { KIN_WAITING_TITLE } from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinPlaceSpace,
  kinSpaceDestinations,
  kinSpaceFolded,
  kinSpaceName,
  kinDestinationName,
  kinPrimarySpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/kin/kinNavCopy";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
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
  kinDestinationAt,
  kinDestinationLink,
  kinInboxWaitingCountAtom,
  kinListShownAt,
} from "./kinListSwitch";
import {
  kinNavRowOf,
  useKinNavDirectory,
  useKinNewSpaceAsk,
  type KinNavSpace,
} from "./kinNavSpaces";
import { EngineArchivedSpaces } from "./engine/EngineArchived";
import { kinEngineShownAtom } from "./engine/kinEngineHooks";
import { KinNavBarMenu, KinNavPinMenu, useKinNavPins } from "./KinNavPins";
import { kinSpaceLucide } from "./kinSpaceIcon";
import { useKinOpenSpaceWaits, useKinTasksNeedsYou } from "./useKinSidebarAttention";
import { kinScheduled } from "./useKinScheduled";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSeesClients } from "./useKinOwnerLevel";
import { useKinDestinations } from "./useKinDestinations";
import { useKinShell } from "./useKinShell";
import type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";

// The row says which one is current; the router's own match would also mark `/kin` (Chats) on
// every page under it.
const ONLY_HERE = { exact: true, includeSearch: false } as const;
const DIRECT_SPACES_LIMIT = 5;

const needsBadgeLabel = (badge: string) => `${badge} need you`;

interface KinNavRow {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly name: string;
  readonly active: boolean;
  readonly link: ReactElement;
  readonly data: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly badge?: { readonly text: string; readonly label: string; readonly urgent: boolean };
  /** Tells it from a row of the same name. */
  readonly mark?: string;
  readonly team?: boolean;
  readonly quiet?: boolean;
  readonly menu?: ReactElement;
}

/**
 * Avalon Flow's sidebar: Waiting on you and Files, then the Spaces in one flat list (pinned first,
 * first five shown directly and any remainder under More spaces), then the utilities. T3's coding
 * threads are not offered in Avalon Flow.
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
  const waitingCount = useAtomValue(kinInboxWaitingCountAtom(environmentId));
  const spaceWaits = useKinOpenSpaceWaits(props);
  // The same number as Tasks' Needs you heading, as the phone's dock badge reads it.
  const tasksNeedYou = useKinTasksNeedsYou(props);
  const shell = useKinShell(environmentId);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { spaces, bar } = useKinNavDirectory(props);
  const seesClients = useKinSeesClients(environmentId);
  const destinations = kinSpaceDestinations(places.destinations, { spaces, bar }, seesClients);
  const utilities = useKinNavUtilities(props, { pathname });
  const current = kinListShownAt(pathname) === "kin" ? kinDestinationAt(pathname) : null;
  const openSpace = /^\/kin\/[^/]+\/[^/]+\/space\/([^/?#]+)/.exec(pathname)?.[1] ?? null;

  const waitingBadge = kinAttentionBadge(waitingCount + spaceWaits.total);
  const waitingRow: KinNavRow = {
    id: "waiting",
    icon: BellIcon,
    name: KIN_WAITING_TITLE,
    active: /^\/kin\/[^/]+\/[^/]+\/waiting(?:$|[/?#])/.test(pathname),
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/kin/$environmentId/$orgId/waiting"
        params={{ environmentId, orgId: props.orgId }}
      />
    ),
    data: { "data-kin-page": "waiting" },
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
  const filesRow: KinNavRow = {
    id: "files",
    icon: FolderIcon,
    name: kinDestinationName("files", shell),
    active: current === "files",
    link: (
      <Link activeOptions={ONLY_HERE} {...kinDestinationLink("files", props, isMobile, pathname)} />
    ),
    data: { "data-kin-destination": "files" },
  };
  const needs = (count: number | undefined) => {
    const text = kinAttentionBadge(count ?? 0);
    return text === null ? {} : { badge: { text, label: needsBadgeLabel(text), urgent: true } };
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
        ...needs(destination === "tasks" ? (tasksNeedYou ?? 0) : 0),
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
  const engine = useAtomValue(kinEngineShownAtom(props));
  const engineAt = /^\/kin\/[^/]+\/[^/]+\/engine\/([^/?#]+)(\/draft)?/.exec(pathname);
  const todays = new Set([...primary, ...others].map((row) => row.name));
  const engineRow = (space: { readonly space: string; readonly name: string }): KinNavRow => ({
    id: `engine:${space.space}`,
    icon: kinSpaceLucide(space.space),
    name: space.name,
    active: engineAt?.[1] === space.space && engineAt[2] === undefined,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/kin/$environmentId/$orgId/engine/$space"
        params={{ ...props, space: space.space }}
      />
    ),
    data: { "data-kin-engine-space": space.space },
  });
  const built = engine.spaces.map((space): KinNavRow => ({
    ...engineRow(space),
    ...needs(spaceWaits.bySpace[space.space] ?? 0),
    ...(todays.has(space.name)
      ? { mark: gt({ context: "beside a Space that will replace the one of the same name" })`New` }
      : {}),
  }));
  const drafts = engine.drafts.map((draft): KinNavRow => ({
    id: `draft:${draft.draftId}`,
    icon: kinSpaceLucide(draft.draftId),
    name: draft.name,
    active: engineAt?.[1] === draft.draftId && engineAt[2] !== undefined,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/kin/$environmentId/$orgId/engine/$space/draft"
        params={{ ...props, space: draft.draftId }}
      />
    ),
    data: { "data-kin-engine-draft": draft.draftId },
    quiet: true,
  }));
  const rows = [...primary, ...others, ...built];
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
            <KinNavLink key={row.id} row={row} onClick={close} />
          ))}
        </SidebarMenu>
        {rows.length === 0 && archived.length === 0 && drafts.length === 0 ? null : (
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
              {directSpaces.map((row) => (
                <KinNavLink key={row.id} row={row} onClick={close} />
              ))}
              {overflowSpaces.length === 0 ? null : (
                <KinNavFold
                  name={gt({
                    context: "sidebar, additional Spaces beyond the first five",
                  })`More spaces`}
                  kind="more"
                  rows={overflowSpaces}
                  start={false}
                  onClick={close}
                />
              )}
              <KinNavFold
                name={gt({ context: "sidebar, Spaces being built that nobody uses yet" })`Drafts`}
                kind="drafts"
                rows={drafts}
                start={false}
                onClick={close}
              />
              <EngineArchivedSpaces target={props}>
                {(away) => (
                  <KinNavFold
                    name={m(KIN_NAV_ARCHIVED_LABEL)}
                    kind="archived"
                    rows={[...archived, ...away.map((space) => engineRow(space))]}
                    start={false}
                    onClick={close}
                  />
                )}
              </EngineArchivedSpaces>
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
  readonly kind: "more" | "drafts" | "archived";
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
        {row.mark === undefined ? null : (
          <span className="flex shrink-0">
            <Badge size="sm" variant="outline">
              {row.mark}
            </Badge>
          </span>
        )}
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

/** The utilities under the Spaces: Scheduled for whoever may read it. */
function useKinNavUtilities(
  target: KinWorkTarget,
  input: { readonly pathname: string },
): ReadonlyArray<KinNavRow> {
  const { environmentId, orgId } = target;
  const { pathname } = input;
  const scheduled = useAtomValue(kinScheduled.listRead.permissionAtom(environmentId));
  const m = useMessages();
  return scheduled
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
        },
      ]
    : [];
}
