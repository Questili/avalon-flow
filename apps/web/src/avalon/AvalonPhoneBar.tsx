import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  AVALON_DOCK_PLACES,
  AVALON_PROSPECTS_NAME,
  avalonBarChoiceTitle,
  avalonBarLayout,
} from "@t3tools/client-runtime/avalon/avalonBar";
import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  avalonPlaceSpace,
  avalonPrimarySpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { FolderIcon, ListIcon, MessagesSquareIcon } from "lucide-react";

import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import {
  avalonDestinationAt,
  avalonDestinationLink,
  avalonInboxUnreadAtom,
} from "./avalonListSwitch";
import { avalonNavRowOf, useAvalonNavDirectory, type AvalonNavSpace } from "./avalonNavSpaces";
import { AVALON_SPACE_PATH } from "./avalonPlaces";
import { avalonPlacesAtom } from "./avalonPlacesAtom";
import { avalonSpaceLucide } from "./avalonSpaceIcon";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonSeesClients } from "./useAvalonOwnerLevel";
import { useAvalonTasksNeedsYou } from "./useAvalonSidebarAttention";
import { useAvalonShell } from "./useAvalonShell";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** A row in AvalonPage's flex column, including while the host is resolving. Never over the composer. */
export function AvalonPhoneBar() {
  const gt = useGT();
  const { isMobile } = useSidebar();
  const host = useAvalonHost();
  if (!isMobile || host._tag === "none") return null;
  const target = avalonHostKeptTarget(host);
  return (
    <nav
      aria-label={gt({ context: "sidebar heading over the work areas" })`Spaces`}
      className="flex h-14 shrink-0 box-content border-t border-border bg-background pb-safe [main:has(:read-write:focus)_&]:hidden"
    >
      {target && <AvalonPhoneTabs {...target} />}
    </nav>
  );
}

function AvalonPhoneTabs(target: AvalonWorkTarget) {
  const m = useMessages();
  const places = useAtomValue(avalonPlacesAtom(target));
  const unread = useAtomValue(avalonInboxUnreadAtom(target.environmentId));
  const tasksNeedYou = useAvalonTasksNeedsYou(target);
  const { spaces, bar, answered } = useAvalonNavDirectory(target);
  const shell = useAvalonShell(target.environmentId);
  const seesClients = useAvalonSeesClients(target.environmentId);
  const layout = avalonBarLayout({
    destinations: places.destinations,
    spaces,
    bar,
    shell,
    seesClients,
  });
  const pathname = useLocation({ select: (location) => location.pathname });
  if (!places.answered || (places.destinations.includes("tasks") && !answered)) return null;

  const labels: Record<string, string> = {
    ...Object.fromEntries(Object.entries(AVALON_DOCK_PLACES).map(([id, label]) => [id, m(label)])),
    prospects: m(AVALON_PROSPECTS_NAME),
  };
  const current = avalonDestinationAt(pathname);
  const [, , , , page, id] = pathname.split("/");
  return layout.tabs.map((tab) => {
    const choice = layout.choices.find((one) => one.id === tab);
    const title = choice ? avalonBarChoiceTitle(choice, labels, tab) : labels[tab];
    const { link, Icon } = phoneLink(tab, target, spaces, seesClients);
    const active =
      page === "space"
        ? avalonNavRowOf(tab) === id && !spaces.some((space) => space.id === id && space.archived)
        : page === "list"
          ? tab === `list:${id}`
          : current === tab;
    const badgeCount = tab === "chats" ? unread : tab === "tasks" ? (tasksNeedYou ?? 0) : 0;
    const badge = avalonAttentionBadge(badgeCount);
    const urgent = tab !== "chats";
    const badgeAria =
      badge === null ? undefined : `${title}, ${badge} ${urgent ? "need you" : "unread"}`;
    return (
      <Link
        key={tab}
        {...link}
        activeOptions={{ exact: true, includeSearch: false }}
        data-avalon-tab={tab}
        aria-current={active ? "page" : undefined}
        aria-label={badgeAria}
        className={cn(
          "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-2xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          active
            ? "font-semibold text-primary dark:text-info-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="relative inline-flex items-center justify-center">
          <Icon aria-hidden className="size-5" strokeWidth={active ? 2.5 : 1.75} />
          {badge === null ? null : (
            <span
              aria-hidden
              className={cn(
                "absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-3xs leading-none font-semibold tabular-nums",
                urgent
                  ? "bg-warning text-warning-foreground"
                  : "bg-primary text-primary-foreground",
              )}
            >
              {badge}
            </span>
          )}
        </span>
        <span className="max-w-full truncate">{title}</span>
      </Link>
    );
  });
}

function phoneLink(
  tab: AvalonDockTab,
  target: AvalonWorkTarget,
  spaces: readonly AvalonNavSpace[],
  seesClients: boolean,
) {
  if (tab === "chats" || tab === "files")
    return {
      link: avalonDestinationLink(tab, target, true),
      Icon: tab === "chats" ? MessagesSquareIcon : FolderIcon,
    };
  if (tab.startsWith("list:"))
    return {
      link: {
        to: "/avalon/$environmentId/$orgId/list/$list",
        params: { ...target, list: tab.slice(5) },
      } as const,
      Icon: ListIcon,
    };
  const space = avalonNavRowOf(tab);
  const primary = avalonPrimarySpace(tab);
  const Icon = avalonSpaceLucide(space, spaces.find((one) => one.id === space)?.icon);
  return {
    Icon,
    link: primary
      ? avalonDestinationLink(
          primary,
          target,
          true,
          null,
          avalonPlaceSpace(spaces, primary, seesClients)?.space ?? null,
        )
      : ({ to: AVALON_SPACE_PATH, params: { ...target, space } } as const),
  };
}
