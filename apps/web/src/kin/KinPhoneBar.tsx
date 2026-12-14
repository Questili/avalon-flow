import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DOCK_PLACES,
  KIN_PROSPECTS_NAME,
  kinBarChoiceTitle,
} from "@t3tools/client-runtime/kin/kinBar";
import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import { kinPlaceSpace, kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { FolderIcon, ListIcon, MessagesSquareIcon } from "lucide-react";

import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import { kinDestinationAt, kinDestinationLink } from "./kinListSwitch";
import { useKinNavLayout } from "./KinNavPins";
import { kinNavRowOf, useKinNavDirectory, type KinNavSpace } from "./kinNavSpaces";
import { KIN_SPACE_PATH } from "./kinPlaces";
import { kinPlacesAtom } from "./kinPlacesAtom";
import { kinSpaceLucide } from "./kinSpaceIcon";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinSeesClients } from "./useKinOwnerLevel";
import { useKinShell } from "./useKinShell";
import type { KinWorkTarget } from "./useKinWork";

/** A row in KinPage's flex column, including while the host is resolving. Never over the composer. */
export function KinPhoneBar() {
  const gt = useGT();
  const { isMobile } = useSidebar();
  const host = useKinHost();
  if (!isMobile || host._tag === "none") return null;
  const target = kinHostKeptTarget(host);
  return (
    <nav
      aria-label={gt({ context: "sidebar heading over the work areas" })`Spaces`}
      className="flex h-14 shrink-0 box-content border-t border-border bg-background pb-safe [main:has(:read-write:focus)_&]:hidden"
    >
      {target && <KinPhoneTabs {...target} />}
    </nav>
  );
}

function KinPhoneTabs(target: KinWorkTarget) {
  const m = useMessages();
  const places = useAtomValue(kinPlacesAtom(target));
  const { spaces, bar, answered } = useKinNavDirectory(target);
  const shell = useKinShell(target.environmentId);
  const seesClients = useKinSeesClients(target.environmentId);
  const layout = useKinNavLayout(target, {
    destinations: places.destinations,
    spaces,
    bar,
    shell,
    seesClients,
  });
  const pathname = useLocation({ select: (location) => location.pathname });
  if (
    !places.answered ||
    (places.destinations.includes("tasks") && (!answered || layout.listsState === "loading"))
  )
    return null;

  const labels: Record<string, string> = {
    ...Object.fromEntries(Object.entries(KIN_DOCK_PLACES).map(([id, label]) => [id, m(label)])),
    prospects: m(KIN_PROSPECTS_NAME),
  };
  const current = kinDestinationAt(pathname);
  const [, , , , page, id] = pathname.split("/");
  return layout.tabs.map((tab) => {
    const choice = layout.choices.find((one) => one.id === tab);
    const title = choice ? kinBarChoiceTitle(choice, labels, tab) : labels[tab];
    const { link, Icon } = phoneLink(tab, target, spaces, seesClients);
    const active =
      page === "space"
        ? kinNavRowOf(tab) === id && !spaces.some((space) => space.id === id && space.archived)
        : page === "list"
          ? tab === `list:${id}`
          : current === tab;
    return (
      <Link
        key={tab}
        {...link}
        activeOptions={{ exact: true, includeSearch: false }}
        data-kin-tab={tab}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-w-11 flex-1 flex-col items-center justify-center gap-1 text-2xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          active
            ? "font-semibold text-primary dark:text-info-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Icon aria-hidden className="size-5" strokeWidth={active ? 2.5 : 1.75} />
        <span className="max-w-full truncate">{title}</span>
      </Link>
    );
  });
}

function phoneLink(
  tab: KinDockTab,
  target: KinWorkTarget,
  spaces: readonly KinNavSpace[],
  seesClients: boolean,
) {
  if (tab === "chats" || tab === "files")
    return {
      link: kinDestinationLink(tab, target, true),
      Icon: tab === "chats" ? MessagesSquareIcon : FolderIcon,
    };
  if (tab.startsWith("list:"))
    return {
      link: {
        to: "/kin/$environmentId/$orgId/list/$list",
        params: { ...target, list: tab.slice(5) },
      } as const,
      Icon: ListIcon,
    };
  const space = kinNavRowOf(tab);
  const primary = kinPrimarySpace(tab);
  const Icon = kinSpaceLucide(space, spaces.find((one) => one.id === space)?.icon);
  return {
    Icon,
    link: primary
      ? kinDestinationLink(
          primary,
          target,
          true,
          null,
          kinPlaceSpace(spaces, primary, seesClients)?.space ?? null,
        )
      : ({ to: KIN_SPACE_PATH, params: { ...target, space } } as const),
  };
}
