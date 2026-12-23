import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  avalonPlaceCount,
  avalonSpacePlaces,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_WAITING_TITLE } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  type LucideIcon,
  MessagesSquareIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactElement, useId, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../components/ui/sidebar";
import { openCommandPalette } from "../commandPaletteBus";
import { cn } from "../lib/utils";
import { EngineArchivedSpaces } from "./engine/EngineArchived";
import { EnginePlaceItems } from "./engine/EnginePlace";
import { NewSpaceDialog } from "./engine/build/NewSpaceDialog";
import { engineIcon } from "./engine/engineIcon";
import { avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import { AvalonEngineSpaceMenu, AvalonEngineSpacesArrangeMenu } from "./AvalonEngineNavMenu";
import { orderEngineSpaces, useAvalonEngineNavPrefs } from "./avalonEngineNavPrefs";
import { avalonInboxUnreadAtom, avalonInboxWaitingCountAtom } from "./avalonListSwitch";
import { useAvalonNewSpaceAsk } from "./avalonNavSpaces";
import { useAvalonOpenSpaceWaits } from "./useAvalonSidebarAttention";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { avalonScheduled } from "./useAvalonScheduled";

// The row says which one is current; the router's own match would also mark `/avalon` (Chats) on
// every page under it.
const ONLY_HERE = { exact: true, includeSearch: false } as const;
const DIRECT_SPACES_LIMIT = 6;

interface AvalonNavRow {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly name: string;
  readonly active: boolean;
  readonly link: ReactElement;
  readonly data: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly badge?: { readonly text: string; readonly label: string; readonly urgent: boolean };
  /** Quiet status pill beside the row name, such as Paused. */
  readonly mark?: string;
  readonly quiet?: boolean;
  readonly menu?: ReactElement;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Avalon Flow's sidebar navigation: Search, Chats, Files, Waiting on you, then the company's own Spaces in
 * the person's order with "+", followed by utilities. T3's coding threads are not offered here.
 */
export function AvalonNav() {
  const target = avalonHostKeptTarget(useAvalonHost());
  if (target === null) return null;
  return <AvalonNavList environmentId={target.environmentId} orgId={target.orgId} />;
}

function AvalonNavList(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  const gt = useGT();
  const m = useMessages();
  const unreadCount = useAtomValue(avalonInboxUnreadAtom(environmentId));
  const waitingCount = useAtomValue(avalonInboxWaitingCountAtom(environmentId));
  const spaceWaits = useAvalonOpenSpaceWaits(props);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const engine = useAtomValue(avalonEngineShownAtom(props));
  const navPrefs = useAvalonEngineNavPrefs(props);
  const utilities = useAvalonNavUtilities(props, { pathname });
  const [announcement, setAnnouncement] = useState("");

  const isHome =
    pathname === "/avalon" ||
    pathname === "/avalon/" ||
    /^\/avalon\/[^/]+\/[^/]+\/?$/.test(pathname);
  const isFiles = /^\/avalon\/[^/]+\/[^/]+\/files(?:$|[/?#])/.test(pathname);
  const isWaiting = /^\/avalon\/[^/]+\/[^/]+\/waiting(?:$|[/?#])/.test(pathname);
  const engineAt = /^\/avalon\/[^/]+\/[^/]+\/engine\/([^/?#]+)(\/draft)?/.exec(pathname);

  const unreadBadge = avalonAttentionBadge(unreadCount);
  const chatsRow: AvalonNavRow = {
    id: "chats",
    icon: MessagesSquareIcon,
    name: gt`Chats`,
    active: isHome,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId"
        params={{ environmentId, orgId }}
      />
    ),
    data: { "data-avalon-page": "chats", "data-avalon-destination": "chats" },
    ...(unreadBadge === null
      ? {}
      : {
          badge: {
            text: unreadBadge,
            label: gt`${{ count: unreadBadge }} unread`,
            urgent: false,
          },
        }),
  };

  const filesRow: AvalonNavRow = {
    id: "files",
    icon: FolderIcon,
    name: gt`Files`,
    active: isFiles,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId/files"
        params={{ environmentId, orgId }}
      />
    ),
    data: { "data-avalon-page": "files", "data-avalon-destination": "files" },
  };

  const waitingBadge = avalonAttentionBadge(waitingCount + spaceWaits.total);
  const waitingRow: AvalonNavRow = {
    id: "waiting",
    icon: BellIcon,
    name: AVALON_WAITING_TITLE,
    active: isWaiting,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId/waiting"
        params={{ environmentId, orgId }}
      />
    ),
    data: { "data-avalon-page": "waiting", "data-avalon-destination": "waiting" },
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

  const searchRow: AvalonNavRow = {
    id: "search",
    icon: SearchIcon,
    name: gt({ context: "sidebar, opens the search box" })`Search`,
    active: false,
    link: <button type="button" onClick={() => openCommandPalette()} />,
    data: { "data-avalon-search": "" },
  };

  const top: ReadonlyArray<AvalonNavRow> = [searchRow, chatsRow, filesRow, waitingRow];

  const ordered = orderEngineSpaces(avalonSpacePlaces(engine.spaces), navPrefs.prefs);

  const moveSpace = (spaceId: string, name: string, delta: -1 | 1) => {
    navPrefs.move(ordered.visible, spaceId, delta);
    setAnnouncement(delta < 0 ? gt`Moved ${{ name }} up` : gt`Moved ${{ name }} down`);
  };

  const makeLiveRow = (
    space: Pick<AvalonSpacePlace, "space" | "name" | "icon"> &
      Partial<Pick<AvalonSpacePlace, "paused" | "spaces" | "opens">>,
    options: { readonly index?: number; readonly hidden?: boolean } = {},
  ): AvalonNavRow => {
    const paused = space.paused === true;
    const opens = space.opens ?? space.space;
    const waits = avalonAttentionBadge(
      avalonPlaceCount({ spaces: space.spaces ?? [] }, spaceWaits.bySpace),
    );
    const isHidden = options.hidden === true;
    const index = options.index ?? -1;
    const canMoveUp = !isHidden && index > 0;
    const canMoveDown = !isHidden && index >= 0 && index < ordered.visible.length - 1;
    return {
      id: `engine:${space.space}`,
      icon: engineIcon(space.icon),
      name: space.name,
      active:
        engineAt !== null &&
        engineAt[2] === undefined &&
        (engineAt[1] === space.space ||
          space.spaces?.some((one) => one.space === engineAt[1]) === true),
      link: (
        <Link
          activeOptions={ONLY_HERE}
          to="/avalon/$environmentId/$orgId/engine/$space"
          params={{ environmentId, orgId, space: opens }}
        />
      ),
      data: {
        "data-avalon-engine-space": space.space,
        ...(paused ? { "data-avalon-space-paused": "true" } : {}),
      },
      ...(paused
        ? {
            mark: gt({ context: "sidebar badge for a paused Space" })`Paused`,
            quiet: true,
          }
        : {}),
      ...(waits === null
        ? {}
        : {
            badge: {
              text: waits,
              label: gt`${{ count: waits }} waiting on you`,
              urgent: true,
            },
          }),
      ...(options.index === undefined && !isHidden
        ? {}
        : {
            menu: (
              <AvalonEngineSpaceMenu
                name={space.name}
                hidden={isHidden}
                place={<EnginePlaceItems row target={props} space={space.space} />}
                canMoveUp={canMoveUp}
                canMoveDown={canMoveDown}
                onMoveUp={() => moveSpace(space.space, space.name, -1)}
                onMoveDown={() => moveSpace(space.space, space.name, 1)}
                onToggleHidden={() => {
                  if (isHidden) {
                    navPrefs.unhide(space.space);
                    setAnnouncement(gt`Showing ${{ name: space.name }} in sidebar`);
                  } else {
                    navPrefs.hide(space.space);
                    setAnnouncement(gt`Hid ${{ name: space.name }} from sidebar`);
                  }
                }}
              />
            ),
            ...(isHidden
              ? {}
              : {
                  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
                    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
                    if (event.key === "ArrowUp" && canMoveUp) {
                      event.preventDefault();
                      moveSpace(space.space, space.name, -1);
                    } else if (event.key === "ArrowDown" && canMoveDown) {
                      event.preventDefault();
                      moveSpace(space.space, space.name, 1);
                    }
                  },
                }),
          }),
    };
  };

  const visibleRows = ordered.visible.map((space, index) => makeLiveRow(space, { index }));
  // Folding away a single Space would take the row it saves.
  const direct = visibleRows.length === DIRECT_SPACES_LIMIT + 1 ? undefined : DIRECT_SPACES_LIMIT;
  const directSpaces = visibleRows.slice(0, direct);
  const overflowSpaces = direct === undefined ? [] : visibleRows.slice(direct);
  const hiddenRows = ordered.hidden.map((space) => makeLiveRow(space, { hidden: true }));

  const drafts = engine.drafts.map((draft): AvalonNavRow => ({
    id: `draft:${draft.draftId}`,
    icon: engineIcon(draft.icon),
    name: draft.name,
    active: engineAt?.[1] === draft.draftId && engineAt[2] !== undefined,
    link: (
      <Link
        activeOptions={ONLY_HERE}
        to="/avalon/$environmentId/$orgId/engine/$space/draft"
        params={{ environmentId, orgId, space: draft.draftId }}
      />
    ),
    data: { "data-avalon-engine-draft": draft.draftId },
    quiet: true,
  }));

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };

  const hasAnyLiveOrDraft = engine.spaces.length > 0 || drafts.length > 0;
  const spacesHeading = useId();
  return (
    <SidebarGroup>
      <nav aria-label="Avalon Flow" className="flex flex-col gap-2">
        <span role="status" aria-live="polite" className="sr-only">
          {announcement}
        </span>
        <SidebarMenu>
          {top.map((row) => (
            <AvalonNavLink key={row.id} row={row} onClick={close} />
          ))}
        </SidebarMenu>
        <div role="group" aria-labelledby={spacesHeading} className="flex flex-col gap-1">
          <div className="flex h-7 items-center gap-1 ps-2 pe-0.5">
            <h2
              id={spacesHeading}
              className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground"
            >
              {gt({ context: "sidebar heading over the work areas" })`Spaces`}
            </h2>
            <AvalonEngineSpacesArrangeMenu
              customizedOrder={ordered.customizedOrder}
              hiddenCount={hiddenRows.length}
              onResetOrder={() => {
                navPrefs.resetOrder();
                setAnnouncement(gt`Reset Spaces order`);
              }}
              onShowAll={() => {
                navPrefs.showAll();
                setAnnouncement(gt`Showing all hidden Spaces`);
              }}
            />
            <AvalonNewSpaceButton {...props} onOpen={close} />
          </div>
          <SidebarMenu>
            {directSpaces.map((row) => (
              <AvalonNavLink key={row.id} row={row} onClick={close} />
            ))}
            {engine.waiting === true ? null : !hasAnyLiveOrDraft ? (
              <AvalonNewSpaceButton {...props} first onOpen={close} />
            ) : visibleRows.length === 0 && hiddenRows.length > 0 ? (
              <p className="px-2 py-1 text-xs text-sidebar-muted-foreground">
                {gt`All Spaces are hidden`}
              </p>
            ) : null}
            {overflowSpaces.length === 0 ? null : (
              <AvalonNavFold
                name={gt({
                  context: "sidebar, additional Spaces beyond the first six",
                })`More Spaces`}
                count={overflowSpaces.length}
                kind="more"
                rows={overflowSpaces}
                start={false}
                onClick={close}
              />
            )}
            <AvalonNavFold
              name={gt({ context: "sidebar, Spaces being built that nobody uses yet" })`Drafts`}
              count={drafts.length}
              kind="drafts"
              rows={drafts}
              start={false}
              onClick={close}
            />
            <AvalonNavFold
              name={gt({ context: "sidebar, Spaces hidden by this person for themselves" })`Hidden`}
              count={hiddenRows.length}
              kind="hidden"
              rows={hiddenRows}
              start={false}
              onClick={close}
            />
            <EngineArchivedSpaces target={props}>
              {(away) => (
                <AvalonNavFold
                  name={m(AVALON_NAV_ARCHIVED_LABEL)}
                  count={away.length}
                  kind="archived"
                  rows={away.map((space) => makeLiveRow(space))}
                  start={false}
                  onClick={close}
                />
              )}
            </EngineArchivedSpaces>
          </SidebarMenu>
        </div>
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
  readonly count?: number;
  readonly kind: "more" | "drafts" | "hidden" | "archived";
  readonly rows: ReadonlyArray<AvalonNavRow>;
  readonly start: boolean | null;
  readonly onClick: () => void;
}) {
  const active = props.rows.some((row) => row.active);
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
          {props.count === undefined ? null : (
            <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
              {props.count}
            </span>
          )}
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
  const Icon = row.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={row.active}
        aria-current={row.active ? "page" : undefined}
        {...row.data}
        onClick={props.onClick}
        onKeyDown={row.onKeyDown}
        render={row.link}
      >
        <Icon />
        <span className={cn("min-w-0 flex-1 truncate", row.quiet && "font-normal")}>
          {row.name}
        </span>
        {row.mark === undefined ? null : (
          <span
            className={cn(
              "flex shrink-0",
              row.menu &&
                "group-hover/menu-item:invisible group-has-[[data-popup-open]]/menu-item:invisible group-has-[[data-avalon-space-menu]:focus-visible]/menu-item:invisible any-pointer-coarse:visible! any-pointer-coarse:me-6",
            )}
          >
            <Badge size="sm" variant="outline">
              {row.mark}
            </Badge>
          </span>
        )}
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

/** Opens the New Space dialog: Spaces' +, or the only row while a company has none (`first`). */
function AvalonNewSpaceButton(
  props: AvalonWorkTarget & { readonly first?: boolean; readonly onOpen: () => void },
) {
  const gt = useGT();
  const ask = useAvalonNewSpaceAsk(props);
  const owner = useAvalonOwnerLevel(props.environmentId);
  const [dialogOpen, setDialogOpen] = useState(false);
  if (!owner && ask === null)
    return props.first ? (
      <p className="px-2 py-1 text-xs text-sidebar-muted-foreground">{gt`No Spaces yet`}</p>
    ) : null;
  const label = gt`New Space`;
  return (
    <>
      {props.first ? (
        <SidebarMenuItem>
          <SidebarMenuButton data-avalon-empty-space-cta="" onClick={() => setDialogOpen(true)}>
            <PlusIcon />
            <span className="min-w-0 flex-1 truncate">{gt`Start your first Space`}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <SharedTooltipTrigger
          label={label}
          side="right"
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={label}
              data-avalon-new-space=""
              onClick={() => setDialogOpen(true)}
            />
          }
        >
          <PlusIcon />
        </SharedTooltipTrigger>
      )}
      <NewSpaceDialog
        target={props}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onDone={props.onOpen}
      />
    </>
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
