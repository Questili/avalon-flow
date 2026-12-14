import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import {
  kinBarMiddleTabs,
  type KinBarChoice,
  type KinBarTab,
} from "@t3tools/client-runtime/kin/kinBar";
import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import {
  kinPrimarySpace,
  type KinNavigationSpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { kinSpaceIcon, type KinSpaceIcon } from "@t3tools/contracts";

import type { AppSymbolName } from "../../components/ui/AppSymbol";

export type KinBarSpace = KinNavigationSpace & {
  readonly icon?: KinSpaceIcon;
  readonly needsYou?: number;
};

/**
 * The same directory entry names a dock tab, its pushed screen and an old link. Deals stands for
 * the starter Prospects until that holds something, so it names Prospects' screen too.
 */
export function kinBarSpaceTitle(
  choices: readonly Pick<KinBarChoice, "id" | "title" | "layout">[],
  space: string,
  labels: Readonly<Record<string, string>>,
): string | undefined {
  const primary = kinPrimarySpace(space);
  const choice =
    choices.find(({ id }) => id === (primary ?? `space:${space}`)) ??
    (space === "prospects" ? choices.find((one) => one.id === "deals" && one.layout) : undefined);
  return choice?.title ?? labels[primary ?? (choice?.id === "deals" ? "prospects" : "")];
}

/** A choice's name: its own, else its tab's; Deals opening the starter Prospects is Prospects. */
export const kinBarChoiceTitle = (
  choice: Pick<KinBarChoice, "id" | "title" | "layout">,
  labels: Readonly<Record<string, string>>,
  nativeTab: string,
) =>
  choice.title ??
  labels[choice.id === "deals" && choice.layout ? "prospects" : nativeTab] ??
  choice.id;

export const KIN_SPACE_SYMBOL: Readonly<Record<KinSpaceIcon, AppSymbolName>> = {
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

export function kinSpaceIdOfTab(tab: string): string | null {
  const primary = kinPrimarySpace(tab);
  if (primary !== null) return primary;
  if (tab.startsWith("space:") && tab.length > "space:".length) {
    return tab.slice("space:".length);
  }
  return null;
}

export function kinBarChoiceSymbol(tab: string, icon?: KinSpaceIcon): AppSymbolName {
  const spaceId = kinSpaceIdOfTab(tab);
  if (spaceId !== null) return KIN_SPACE_SYMBOL[kinSpaceIcon(spaceId, icon)];
  if (tab === "deals") return KIN_SPACE_SYMBOL.prospects;
  return "list.bullet";
}

/** A dock tab's symbol: Chats and Files keep theirs, every other place shows its Space's icon. */
export function kinDockSymbol(
  tab: string,
  icons?: Readonly<Record<string, KinSpaceIcon>>,
): AppSymbolName {
  if (tab === "chats") return "text.bubble";
  if (tab === "files") return "doc.text";
  return kinBarChoiceSymbol(tab, icons?.[tab]);
}

/** Each listed Space's chosen icon, keyed by its dock tab. */
export function kinDockIcons(
  spaces: readonly KinBarSpace[],
): Readonly<Record<string, KinSpaceIcon>> {
  const icons: Record<string, KinSpaceIcon> = {};
  for (const space of spaces) {
    if (space.archived || space.icon === undefined) continue;
    icons[kinPrimarySpace(space.id) ?? `space:${space.id}`] = space.icon;
  }
  return icons;
}

/**
 * iOS's native bar draws Chats, Files, lists and the primary places with their own symbols, and
 * any other place with a list icon. Only a dock of those keeps the native bar.
 */
export const kinDockNativeDraws = (tabs: readonly string[]) =>
  tabs.every((tab) => tab !== "deals" && !tab.startsWith("space:"));

/** Only shown tabs carry a badge, so a count never reaches a place this dock doesn't hold. */
export function kinDockShownBadges<Tab extends string>(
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
export function kinActiveReplaceTarget<T extends { readonly id: KinBarTab }>(input: {
  readonly target: T | null;
  readonly canPin: boolean;
  readonly choices: readonly { readonly id: KinBarTab }[];
  readonly pinned: readonly KinBarTab[];
}): T | null {
  const { target, canPin, choices, pinned } = input;
  if (target === null || !canPin) return null;
  if (pinned.includes(target.id)) return null;
  return choices.some((choice) => choice.id === target.id) ? target : null;
}

/** Guard state for All spaces: loading until answered, unavailable without Work access. */
export function kinAllSpacesAccessState(input: {
  readonly answered: boolean;
  readonly status: "loading" | "unavailable" | "ready";
  readonly work: boolean;
}): { readonly kind: "loading" | "unavailable" | "ready" } {
  if (!input.answered || input.status === "loading") return { kind: "loading" };
  if (!input.work) return { kind: "unavailable" };
  return { kind: "ready" };
}

export function kinBarSpaceNeedsYou(
  spaces: readonly KinBarSpace[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const space of spaces) {
    if (space.archived || !space.needsYou || space.needsYou <= 0) continue;
    const tab = kinPrimarySpace(space.id) ?? `space:${space.id}`;
    counts[tab] = space.needsYou;
  }
  return counts;
}

export function kinDockBadges(input: {
  readonly base?: Partial<Readonly<Record<KinDockTab, string>>>;
  readonly tasksNeedsYou: number | null;
  readonly spaceNeedsYou?: Readonly<Record<string, number>>;
}): Partial<Readonly<Record<KinDockTab, string>>> {
  const next: Partial<Record<KinDockTab, string>> = { ...input.base };
  for (const [tab, count] of Object.entries(input.spaceNeedsYou ?? {})) {
    if (tab === "tasks") continue;
    const badge = kinAttentionBadge(count);
    if (badge !== null) next[tab as KinDockTab] = badge;
  }
  const tasksSpace = input.spaceNeedsYou?.tasks ?? 0;
  const tasksTotal = input.tasksNeedsYou === null ? tasksSpace : input.tasksNeedsYou + tasksSpace;
  const tasksBadge = kinAttentionBadge(tasksTotal);
  if (tasksBadge !== null) next.tasks = tasksBadge;
  return next;
}

export interface KinAllSpaceRow {
  readonly id: KinBarTab;
  readonly spaceId: string;
  readonly title: string;
  readonly icon: KinSpaceIcon;
  readonly symbol: AppSymbolName;
  readonly shared: boolean;
  readonly needsYou: number;
  readonly badge: string | null;
  readonly pinned: boolean;
  readonly layout?: "starter" | "customized";
}

export interface KinAllOtherRow {
  readonly id: KinBarTab;
  readonly title: string;
  readonly symbol: AppSymbolName;
  readonly pinned: boolean;
}

export interface KinArchivedSpaceRow {
  readonly id: string;
  readonly name: string;
  readonly icon: KinSpaceIcon;
  readonly symbol: AppSymbolName;
  readonly shared: boolean;
}

/** One Spaces list for All spaces: pinned spaces first in bar order, then the rest, with icons and badges. */
export function kinAllSpacesModel(input: {
  readonly choices: readonly (Omit<KinBarChoice, "title"> & { readonly title: string })[];
  readonly spaces: readonly KinBarSpace[];
  readonly tabs: readonly KinDockTab[];
  readonly tasksNeedsYou?: number | null;
}) {
  const pinned = kinBarMiddleTabs(input.tabs);
  const pinnedRank = new Map<KinBarTab, number>(pinned.map((tab, index) => [tab, index]));
  const bySpaceId = new Map(input.spaces.map((space) => [space.id, space]));
  const pinnedSpaces: Array<{ readonly rank: number; readonly row: KinAllSpaceRow }> = [];
  const unpinnedSpaces: KinAllSpaceRow[] = [];
  const other: KinAllOtherRow[] = [];

  for (const choice of input.choices) {
    const spaceId = kinSpaceIdOfTab(choice.id);
    const rank = pinnedRank.get(choice.id);
    const isPinned = rank !== undefined;
    if (spaceId === null) {
      other.push({
        id: choice.id,
        title: choice.title,
        symbol: kinBarChoiceSymbol(choice.id),
        pinned: isPinned,
      });
      continue;
    }
    const matched = bySpaceId.get(spaceId);
    const icon = kinSpaceIcon(spaceId, matched?.icon);
    const spaceNeeds = matched?.needsYou ?? 0;
    const needsYou = choice.id === "tasks" ? (input.tasksNeedsYou ?? 0) + spaceNeeds : spaceNeeds;
    const row: KinAllSpaceRow = {
      id: choice.id,
      spaceId,
      title: choice.title,
      icon,
      symbol: KIN_SPACE_SYMBOL[icon],
      shared: matched?.shared === true,
      needsYou,
      badge: kinAttentionBadge(needsYou),
      pinned: isPinned,
      ...(choice.layout === undefined ? {} : { layout: choice.layout }),
    };
    if (rank !== undefined) pinnedSpaces.push({ rank, row });
    else unpinnedSpaces.push(row);
  }
  pinnedSpaces.sort((a, b) => a.rank - b.rank);
  const spaces = [...pinnedSpaces.map((entry) => entry.row), ...unpinnedSpaces];
  const archived: KinArchivedSpaceRow[] = input.spaces
    .filter((space) => space.archived === true)
    .map((space) => {
      const icon = kinSpaceIcon(space.id, space.icon);
      return {
        id: space.id,
        name: space.name,
        icon,
        symbol: KIN_SPACE_SYMBOL[icon],
        shared: space.shared === true,
      };
    });
  return { spaces, other, archived, pinned, full: pinned.length >= 3 };
}
