import { useAtomValue } from "@effect/atom-react";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { avalonPlaceCount, avalonSpacePlaces } from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { FolderIcon, HouseIcon, type LucideIcon, MessagesSquareIcon } from "lucide-react";

import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import { engineIcon } from "./engine/engineIcon";
import { avalonBarOrderAtom, avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import { orderEngineSpaces, useAvalonEngineNavPrefs } from "./avalonEngineNavPrefs";
import { avalonInboxUnreadAtom } from "./avalonListSwitch";
import { useAvalonHomeMark } from "./useAvalonHomeMark";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonOpenSpaceWaits } from "./useAvalonSidebarAttention";

type ShellTabTarget =
  | { readonly to: "/avalon/$environmentId/$orgId"; readonly params: AvalonScreenTarget }
  | { readonly to: "/avalon/$environmentId/$orgId/chats"; readonly params: AvalonScreenTarget }
  | { readonly to: "/avalon/$environmentId/$orgId/files"; readonly params: AvalonScreenTarget }
  | {
      readonly to: "/avalon/$environmentId/$orgId/engine/$space";
      readonly params: AvalonScreenTarget & { readonly space: string };
    };

interface ShellTab {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly active: boolean;
  readonly target: ShellTabTarget;
  /** An empty text is a dot. */
  readonly badge?: { readonly text: string; readonly label: string; readonly urgent: boolean };
}

const BAR_SPACES = 2;

/** Narrow-screen bottom bar: Home, Chats, the person's first Spaces, and Files. */
export function AvalonShellPhoneBar() {
  const gt = useGT();
  const { isMobile } = useSidebar();
  const host = useAvalonHost();
  if (!isMobile || host._tag === "none") return null;
  const target = avalonHostKeptTarget(host);
  return (
    <nav
      aria-label={gt({ context: "bottom bar on a narrow screen" })`Avalon Flow navigation`}
      className="flex h-14 shrink-0 box-content border-t border-border bg-background pb-safe [main:has(:read-write:focus)_&]:hidden"
    >
      {target && <AvalonShellPhoneTabs {...target} />}
    </nav>
  );
}

function AvalonShellPhoneTabs(target: AvalonScreenTarget) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = target;
  const pathname = useLocation({ select: (location) => location.pathname });
  const unread = useAtomValue(avalonInboxUnreadAtom(environmentId));
  const mark = useAvalonHomeMark(target);
  const spaceWaits = useAvalonOpenSpaceWaits(target);
  const engine = useAtomValue(avalonEngineShownAtom(target));
  const { prefs } = useAvalonEngineNavPrefs(target);

  const ordered = orderEngineSpaces(avalonSpacePlaces(engine.spaces), prefs);
  const start = useAtomValue(avalonBarOrderAtom(target));
  // Their own order wins. Until they make one, the bar starts with what waits on them most.
  const first =
    prefs.order.length > 0
      ? ordered.visible
      : (start ?? []).flatMap((space) => ordered.visible.find((one) => one.space === space) ?? []);
  const topSpaces = first.slice(0, BAR_SPACES);
  const unknown = prefs.order.length === 0 && start === null;
  const engineAt = /^\/avalon\/[^/]+\/[^/]+\/engine\/([^/?#]+)(\/draft)?/.exec(pathname);
  const isFiles = /^\/avalon\/[^/]+\/[^/]+\/files(?:$|[/?#])/.test(pathname);
  const isHome = /^\/avalon(?:\/[^/]+\/[^/]+)?\/?$/.test(pathname);
  const isChats = !isHome && !isFiles && engineAt === null && !pathname.includes("/scheduled");

  const unreadBadge = avalonAttentionBadge(unread);
  const tabs: ReadonlyArray<ShellTab | null> = [
    {
      id: "home",
      label: m(AVALON_HOME.title),
      icon: HouseIcon,
      active: isHome,
      target: { to: "/avalon/$environmentId/$orgId", params: { environmentId, orgId } },
      ...(mark.count !== null
        ? {
            badge: {
              text: mark.count,
              label: gt`${{ count: mark.count }} waiting on you`,
              urgent: true,
            },
          }
        : mark.news
          ? { badge: { text: "", label: gt`New`, urgent: false } }
          : {}),
    },
    {
      id: "chats",
      label: gt`Chats`,
      icon: MessagesSquareIcon,
      active: isChats,
      target: { to: "/avalon/$environmentId/$orgId/chats", params: { environmentId, orgId } },
      ...(unreadBadge === null
        ? {}
        : {
            badge: {
              text: unreadBadge,
              label: gt`${{ count: unreadBadge }} unread`,
              urgent: false,
            },
          }),
    },
    // Room for them until what waits is known, so no other tab moves when they come.
    ...(unknown ? ordered.visible.slice(0, BAR_SPACES).map(() => null) : []),
    ...topSpaces.map((place): ShellTab => {
      const waits = avalonAttentionBadge(avalonPlaceCount(place, spaceWaits.bySpace));
      return {
        id: `engine:${place.space}`,
        label: place.name,
        icon: engineIcon(place.icon),
        active:
          engineAt !== null &&
          engineAt[2] === undefined &&
          (place.space === engineAt[1] || place.spaces.some((one) => one.space === engineAt[1])),
        target: {
          to: "/avalon/$environmentId/$orgId/engine/$space" as const,
          params: { environmentId, orgId, space: place.opens },
        },
        ...(waits === null
          ? {}
          : {
              badge: {
                text: waits,
                label: gt`${{ count: waits }} waiting on you`,
                urgent: true,
              },
            }),
      };
    }),
    {
      id: "files",
      label: gt`Files`,
      icon: FolderIcon,
      active: isFiles,
      target: { to: "/avalon/$environmentId/$orgId/files", params: { environmentId, orgId } },
    },
  ];

  return tabs.map((tab, at) => {
    // oxlint-disable-next-line react/no-array-index-key -- an empty place has nothing else to go by.
    if (tab === null) return <span key={`empty:${at}`} aria-hidden className="min-w-0 flex-1" />;
    const Icon = tab.icon;
    const ariaLabel = tab.badge === undefined ? undefined : `${tab.label}, ${tab.badge.label}`;
    return (
      <Link
        key={tab.id}
        {...tab.target}
        activeOptions={{ exact: true, includeSearch: false }}
        data-avalon-tab={tab.id}
        aria-current={tab.active ? "page" : undefined}
        aria-label={ariaLabel}
        className={cn(
          "flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-2xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          tab.active
            ? "font-semibold text-primary dark:text-info-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="relative inline-flex items-center justify-center">
          <Icon aria-hidden className="size-5" strokeWidth={tab.active ? 2.5 : 1.75} />
          {tab.badge === undefined ? null : (
            <span
              aria-hidden
              className={cn(
                "absolute rounded-full",
                tab.badge.text === ""
                  ? "-top-0.5 -right-1 size-2"
                  : "-top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center px-1 text-3xs leading-none font-semibold tabular-nums",
                tab.badge.urgent ? "bg-warning text-black" : "bg-primary text-primary-foreground",
              )}
            >
              {tab.badge.text}
            </span>
          )}
        </span>
        <span className="max-w-full truncate">{tab.label}</span>
      </Link>
    );
  });
}
