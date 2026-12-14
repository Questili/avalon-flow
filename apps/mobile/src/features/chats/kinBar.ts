import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import {
  kinPlaceSpace,
  kinPrimaryLayout,
  kinPrimarySpace,
  type KinDestination,
  type KinNavigationSpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import {
  kinListSections,
  kinPlaceInDock,
  kinSectionName,
  kinSectionOn,
  kinSectionRenamed,
} from "@t3tools/client-runtime/kin/kinShell";
import {
  kinSpaceIcon,
  type KinShell,
  type KinSpaceBar,
  type KinSpaceIcon,
} from "@t3tools/contracts";

import type { AppSymbolName } from "../../components/ui/AppSymbol";

export type KinBarTab = Exclude<KinDockTab, "chats" | "files">;

export type KinBarSpace = KinNavigationSpace & {
  readonly icon?: KinSpaceIcon;
  readonly needsYou?: number;
};

type Choice = {
  id: KinBarTab;
  title?: string;
  team: boolean;
  layout?: "starter" | "customized";
};

/** The same directory entry names a dock tab, its pushed screen and an old link. */
export function kinBarSpaceTitle(
  choices: readonly Pick<Choice, "id" | "title">[],
  space: string,
  labels: Readonly<Record<string, string>>,
): string | undefined {
  const primary = kinPrimarySpace(space);
  const choice = choices.find(({ id }) => id === (primary ?? `space:${space}`));
  return choice?.title ?? (primary ? labels[primary] : undefined);
}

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

export function kinBarMiddleTabs(tabs: readonly KinDockTab[]): readonly KinBarTab[] {
  return tabs.filter((tab): tab is KinBarTab => tab !== "chats" && tab !== "files");
}

export type KinBarPinResult =
  | { readonly kind: "save"; readonly tabs: readonly KinBarTab[] }
  | { readonly kind: "full"; readonly current: readonly KinBarTab[] };

/** Toggle a personal bottom-bar pin while keeping existing tab order and the 3-slot cap. */
export function kinBarTogglePin(input: {
  readonly current: readonly KinBarTab[];
  readonly tab: KinBarTab;
  readonly replace?: KinBarTab;
}): KinBarPinResult {
  const { current, tab, replace } = input;
  if (current.includes(tab)) {
    return { kind: "save", tabs: current.filter((id) => id !== tab) };
  }
  if (current.length < 3) {
    return { kind: "save", tabs: [...current, tab] };
  }
  if (replace !== undefined && current.includes(replace)) {
    return { kind: "save", tabs: current.map((id) => (id === replace ? tab : id)) };
  }
  return { kind: "full", current };
}

export type KinBarPersonalAction =
  | { readonly kind: "toggle"; readonly tab: KinBarTab }
  | { readonly kind: "replace"; readonly replace: KinBarTab; readonly add: KinBarTab }
  | { readonly kind: "reset" };

export type KinBarPersonalMutation =
  | {
      readonly kind: "save";
      readonly scope: "personal";
      readonly rev: number;
      readonly tabs: readonly KinBarTab[] | null;
    }
  | { readonly kind: "full"; readonly current: readonly KinBarTab[] }
  | { readonly kind: "noop" };

/** Compute a personal bottom-bar mutation without ever touching team defaults. */
export function kinBarPersonalMutation(input: {
  readonly bar: KinSpaceBar | null;
  readonly current: readonly KinBarTab[];
  readonly action: KinBarPersonalAction;
}): KinBarPersonalMutation {
  const { bar, current, action } = input;
  if (bar === null) return { kind: "noop" };
  if (action.kind === "reset") {
    return { kind: "save", scope: "personal", rev: bar.personal.rev, tabs: null };
  }
  const next =
    action.kind === "toggle"
      ? kinBarTogglePin({ current, tab: action.tab })
      : kinBarTogglePin({ current, tab: action.add, replace: action.replace });
  if (next.kind === "full") return next;
  return { kind: "save", scope: "personal", rev: bar.personal.rev, tabs: next.tabs };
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
  readonly bar: KinSpaceBar | null;
}):
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly canPin: boolean; readonly personalCustomized: boolean } {
  if (!input.answered || input.status === "loading") return { kind: "loading" };
  if (!input.work) return { kind: "unavailable" };
  return {
    kind: "ready",
    canPin: input.bar !== null,
    personalCustomized: input.bar !== null && input.bar.personal.tabs !== null,
  };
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
  readonly choices: readonly (Omit<Choice, "title"> & { readonly title: string })[];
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

/**
 * Older bars could pin both the full view and its Space, Deals once Prospects exists, or Clients
 * once a project-only viewer has the Projects Space. Keep the first position.
 */
export function kinBarOrder(
  order: readonly string[],
  collapse: { readonly deals: boolean; readonly clients: boolean },
) {
  return [
    ...new Set(
      order.map((tab) => {
        const canonical = tab.startsWith("space:") ? (kinPrimarySpace(tab.slice(6)) ?? tab) : tab;
        if (canonical === "deals" && collapse.deals) return "space:prospects";
        if (canonical === "clients" && collapse.clients) return "space:projects";
        return canonical;
      }),
    ),
  ];
}

/** A layout is a preference, never a grant. Resolve names from this viewer's directory. */
export function kinBarLayout(input: {
  destinations: readonly KinDestination[];
  shell: KinShell | null | undefined;
  seesClients: boolean;
  bar: KinSpaceBar | undefined;
  spaces: readonly KinBarSpace[];
  lists: readonly { list: string; name: string }[];
}) {
  const { destinations, shell, bar, seesClients } = input;
  const choices: Choice[] = [];
  const defaults: KinDockTab[] = [];
  const work = destinations.includes("tasks");
  let collapseDeals = false;
  let collapseClients = false;
  if (work) {
    collapseClients =
      destinations.includes("clients") &&
      kinPlaceSpace(input.spaces, "clients", seesClients)?.space === "projects";
    for (const id of destinations) {
      if (id === "chats" || id === "files") continue;
      if (id === "clients" && collapseClients) {
        if (kinPlaceInDock(shell, id)) defaults.push("space:projects");
        continue;
      }
      const layout = kinPrimaryLayout(input.spaces, id, seesClients);
      const title = layout?.customized
        ? layout.name
        : id === "clients" && kinSectionRenamed(shell)
          ? kinSectionName(shell, id)
          : undefined;
      choices.push({
        id,
        team: true,
        ...(title === undefined ? {} : { title }),
        ...(layout ? { layout: layout.customized ? "customized" : "starter" } : {}),
      });
      if (id === "tasks" || kinPlaceInDock(shell, id)) defaults.push(id);
    }
    const clients = seesClients && destinations.includes("clients");
    const hasProspects =
      clients && input.spaces.some((space) => space.id === "prospects" && !space.archived);
    const dealsOn = kinSectionOn(shell, "deals");
    collapseDeals = hasProspects && dealsOn;
    if (clients && dealsOn && !hasProspects) choices.push({ id: "deals", team: true });
    for (const space of input.spaces) {
      if (space.archived || kinPrimarySpace(space.id)) continue;
      if (space.id === "prospects" && !clients) continue;
      choices.push({
        id: `space:${space.id}`,
        title: space.name,
        team: space.shared === true || ["projects", "prospects"].includes(space.id),
      });
    }
    const names = new Map(input.lists.map((list) => [list.list, list.name]));
    for (const section of kinListSections(shell)) {
      const title = names.get(section.list);
      if (!section.on || title === undefined) continue;
      choices.push({ id: section.id, title, team: true });
      if (section.dock && defaults.length < 3) defaults.push(section.id);
    }
  }
  const collapse = { deals: collapseDeals, clients: collapseClients };
  const selected = bar?.personal.tabs ?? bar?.team.tabs ?? defaults;
  const offered = new Map<string, Choice>(choices.map((choice) => [choice.id, choice]));
  const tabs: KinDockTab[] = ["chats"];
  for (const id of kinBarOrder(selected, collapse)) {
    const choice = offered.get(id);
    if (choice && tabs.length < 4 && !tabs.includes(choice.id)) tabs.push(choice.id);
  }
  if (work && destinations.includes("files")) tabs.push("files");
  return { tabs, defaults, choices, collapse };
}
