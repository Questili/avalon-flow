import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  avalonBarMiddleTabs,
  type AvalonBarChoice,
  type AvalonBarTab,
} from "@t3tools/client-runtime/avalon/avalonBar";
import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  avalonPrimarySpace,
  type AvalonNavigationSpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonSpaceIcon, type AvalonSpaceIcon } from "@t3tools/contracts";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { engineIcon } from "./engine/engineIcon";
import { avalonPhoneSpaceId, type AvalonPhoneDockIcons } from "./avalonPhoneDock";

export type AvalonBarSpace = AvalonNavigationSpace & {
  readonly icon?: AvalonSpaceIcon;
};

/**
 * The same directory entry names a dock tab, its pushed screen and an old link. Deals stands for
 * the starter Prospects until that holds something, so it names Prospects' screen too.
 */
export function avalonBarSpaceTitle(
  choices: readonly Pick<AvalonBarChoice, "id" | "title" | "layout">[],
  space: string,
  labels: Readonly<Record<string, string>>,
): string | undefined {
  const primary = avalonPrimarySpace(space);
  const choice =
    choices.find(({ id }) => id === (primary ?? `space:${space}`)) ??
    (space === "prospects" ? choices.find((one) => one.id === "deals" && one.layout) : undefined);
  return choice?.title ?? labels[primary ?? (choice?.id === "deals" ? "prospects" : "")];
}

export { avalonBarChoiceTitle } from "@t3tools/client-runtime/avalon/avalonBar";

export const AVALON_SPACE_SYMBOL: Readonly<Record<AvalonSpaceIcon, AppSymbolName>> = {
  tasks: "checkmark.circle",
  money: "banknote",
  clients: "person.2",
  projects: "square.split.2x1",
  prospects: "target",
  stamp: { ios: "checkmark.seal", android: "check" },
  wrench: "wrench.and.screwdriver",
  calendar: "calendar.badge.clock",
  clipboard: { ios: "list.clipboard", android: "content_paste" },
  layers: "square.grid.2x2",
  briefcase: { ios: "briefcase", android: "folder" },
  heart: "star",
  package: "cube",
  flag: "flag",
};

export function avalonSpaceIdOfTab(tab: string): string | null {
  const primary = avalonPrimarySpace(tab);
  if (primary !== null) return primary;
  if (tab.startsWith("space:") && tab.length > "space:".length) {
    return tab.slice("space:".length);
  }
  return null;
}

export function avalonBarChoiceSymbol(tab: string, icon?: AvalonSpaceIcon): AppSymbolName {
  const spaceId = avalonSpaceIdOfTab(tab);
  if (spaceId !== null) return AVALON_SPACE_SYMBOL[avalonSpaceIcon(spaceId, icon)];
  if (tab === "deals") return AVALON_SPACE_SYMBOL.prospects;
  return "list.bullet";
}

/** Insert a Space into a full bar order: before trailing Files when present, else at the end. */
export function avalonBarInsertTab(tabs: readonly string[], id: string): readonly string[] {
  return tabs.at(-1) === "files" ? [...tabs.slice(0, -1), id, "files"] : [...tabs, id];
}

/** A dock tab's symbol: Chats, Files, and Waiting keep theirs, and each Space has its own. */
export const avalonPhoneDockSymbol = (tab: string, icons?: AvalonPhoneDockIcons): AppSymbolName =>
  avalonPhoneSpaceId(tab) === null ? avalonDockSymbol(tab) : engineIcon(icons?.[tab]);

export function avalonDockSymbol(
  tab: string,
  icons?: Readonly<Record<string, AvalonSpaceIcon>>,
): AppSymbolName {
  if (tab === "chats") return "text.bubble";
  if (tab === "files") return "folder";
  if (tab === "waiting") return "exclamationmark.shield";
  return avalonBarChoiceSymbol(tab, icons?.[tab]);
}

/** Each listed Space's chosen icon, keyed by its dock tab. */
export function avalonDockIcons(
  spaces: readonly AvalonBarSpace[],
): Readonly<Record<string, AvalonSpaceIcon>> {
  const icons: Record<string, AvalonSpaceIcon> = {};
  for (const space of spaces) {
    if (space.archived || space.icon === undefined) continue;
    icons[avalonPrimarySpace(space.id) ?? `space:${space.id}`] = space.icon;
  }
  return icons;
}

/** Only shown tabs carry a badge, so a count never reaches a place this dock doesn't hold. */
export function avalonDockShownBadges<Tab extends string>(
  tabs: readonly Tab[],
  badges: Partial<Readonly<Record<string, string>>> | undefined,
): ReadonlyMap<Tab, string> {
  return new Map(
    tabs.flatMap((tab) => {
      const badge = badges?.[tab];
      return badge === undefined || badge === "" ? [] : [[tab, badge] as const];
    }),
  );
}

/** Keep a pending full-bar replacement target open only while live state still needs it. */
export function avalonActiveReplaceTarget<T extends { readonly id: AvalonBarTab }>(input: {
  readonly target: T | null;
  readonly canPin: boolean;
  readonly choices: readonly { readonly id: AvalonBarTab }[];
  readonly pinned: readonly AvalonBarTab[];
}): T | null {
  const { target, canPin, choices, pinned } = input;
  if (target === null || !canPin) return null;
  if (pinned.includes(target.id)) return null;
  return choices.some((choice) => choice.id === target.id) ? target : null;
}

/** Guard state for All spaces: loading until answered, unavailable without Work access. */
export function avalonAllSpacesAccessState(input: {
  readonly answered: boolean;
  readonly status: "loading" | "unavailable" | "ready";
  readonly work: boolean;
}): { readonly kind: "loading" | "unavailable" | "ready" } {
  if (!input.answered || input.status === "loading") return { kind: "loading" };
  if (!input.work) return { kind: "unavailable" };
  return { kind: "ready" };
}

export function avalonDockBadges(input: {
  readonly base?: Partial<Readonly<Record<AvalonDockTab, string>>>;
  readonly tasksNeedsYou: number | null;
  readonly spaceCounts?: Readonly<Record<string, number>> | undefined;
}): Partial<Readonly<Record<AvalonDockTab, string>>> {
  const next: Partial<Record<string, string>> = { ...input.base };
  const tasksBadge = avalonAttentionBadge(input.tasksNeedsYou ?? 0);
  if (tasksBadge !== null) next.tasks = tasksBadge;
  for (const [space, count] of Object.entries(input.spaceCounts ?? {})) {
    const badge = avalonAttentionBadge(count);
    if (badge === null) continue;
    const key = avalonPrimarySpace(space) ?? `space:${space}`;
    if (key === "tasks" && tasksBadge !== null) continue;
    next[key] = badge;
  }
  return next as Partial<Readonly<Record<AvalonDockTab, string>>>;
}

export interface AvalonAllSpaceRow {
  readonly id: AvalonBarTab;
  readonly spaceId: string;
  readonly title: string;
  readonly icon: AvalonSpaceIcon;
  readonly symbol: AppSymbolName;
  readonly shared: boolean;
  readonly needsYou: number;
  readonly badge: string | null;
  readonly pinned: boolean;
  readonly layout?: "starter" | "customized";
}

export interface AvalonAllOtherRow {
  readonly id: AvalonBarTab;
  readonly title: string;
  readonly symbol: AppSymbolName;
  readonly pinned: boolean;
}

export interface AvalonArchivedSpaceRow {
  readonly id: string;
  readonly name: string;
  readonly icon: AvalonSpaceIcon;
  readonly symbol: AppSymbolName;
  readonly shared: boolean;
}

/** One Spaces list for All spaces: pinned spaces first in bar order, then the rest, with icons and badges. */
export function avalonAllSpacesModel(input: {
  readonly choices: readonly (Omit<AvalonBarChoice, "title"> & { readonly title: string })[];
  readonly spaces: readonly AvalonBarSpace[];
  readonly tabs: readonly AvalonDockTab[];
  readonly tasksNeedsYou?: number | null;
}) {
  const pinned = avalonBarMiddleTabs(input.tabs);
  const pinnedRank = new Map<AvalonBarTab, number>(pinned.map((tab, index) => [tab, index]));
  const bySpaceId = new Map(input.spaces.map((space) => [space.id, space]));
  const pinnedSpaces: Array<{ readonly rank: number; readonly row: AvalonAllSpaceRow }> = [];
  const unpinnedSpaces: AvalonAllSpaceRow[] = [];
  const other: AvalonAllOtherRow[] = [];

  for (const choice of input.choices) {
    const spaceId = avalonSpaceIdOfTab(choice.id);
    const rank = pinnedRank.get(choice.id);
    const isPinned = rank !== undefined;
    if (spaceId === null) {
      other.push({
        id: choice.id,
        title: choice.title,
        symbol: avalonBarChoiceSymbol(choice.id),
        pinned: isPinned,
      });
      continue;
    }
    const matched = bySpaceId.get(spaceId);
    const icon = avalonSpaceIcon(spaceId, matched?.icon);
    const needsYou = choice.id === "tasks" ? (input.tasksNeedsYou ?? 0) : 0;
    const row: AvalonAllSpaceRow = {
      id: choice.id,
      spaceId,
      title: choice.title,
      icon,
      symbol: AVALON_SPACE_SYMBOL[icon],
      shared: matched?.shared === true,
      needsYou,
      badge: avalonAttentionBadge(needsYou),
      pinned: isPinned,
      ...(choice.layout === undefined ? {} : { layout: choice.layout }),
    };
    if (rank !== undefined) pinnedSpaces.push({ rank, row });
    else unpinnedSpaces.push(row);
  }
  pinnedSpaces.sort((a, b) => a.rank - b.rank);
  const spaces = [...pinnedSpaces.map((entry) => entry.row), ...unpinnedSpaces];
  const archived: AvalonArchivedSpaceRow[] = input.spaces
    .filter((space) => space.archived === true)
    .map((space) => {
      const icon = avalonSpaceIcon(space.id, space.icon);
      return {
        id: space.id,
        name: space.name,
        icon,
        symbol: AVALON_SPACE_SYMBOL[icon],
        shared: space.shared === true,
      };
    });
  return { spaces, other, archived, pinned, full: pinned.length >= 3 };
}
