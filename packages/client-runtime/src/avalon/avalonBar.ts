import type { AvalonDockTab } from "./avalonJoin.ts";
import {
  avalonPlaceSpace,
  avalonSpaceDestinations,
  avalonPrimaryLayout,
  avalonPrimarySpace,
  type AvalonDestination,
  type AvalonNavigationSpace,
} from "./avalonNavigation.ts";
import { avalonSectionName, avalonSectionOn, avalonSectionRenamed } from "./avalonShell.ts";
import {
  avalonBarDefaults,
  avalonBarIsFixedTab,
  avalonBarNormalizeTabs,
  avalonBarOrder,
  type AvalonShell,
  type AvalonSpaceBar,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

/** The bar's words that the phone's editor and the web sidebar's menu both say. */
export const AVALON_BAR_COPY = {
  followTeam: msg("Use team default"),
  restoreOriginal: msg("Restore original order"),
} as const;

export const AVALON_DEALS_TAB = msg("Deals");
/** What Deals goes by while it opens the starter Prospects Space (`avalonBarChoiceTitle`). */
export const AVALON_PROSPECTS_NAME = msg("Prospects");

export const AVALON_DOCK_PLACES = {
  chats: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  tasks: msg({ context: "navigation tab, the team's tasks" })`Tasks`,
  money: msg({ context: "navigation tab, the company's money" })`Money`,
  clients: msg({ context: "navigation tab, the company's clients" })`Clients`,
  files: msg({ context: "navigation tab, the company's files" })`Files`,
  deals: AVALON_DEALS_TAB,
};

/** A choice's name: its own, else its tab's; Deals opening the starter Prospects is Prospects. */
export const avalonBarChoiceTitle = (
  choice: Pick<AvalonBarChoice, "id" | "title" | "layout">,
  labels: Readonly<Record<string, string>>,
  nativeTab: string,
) =>
  choice.title ??
  labels[choice.id === "deals" && choice.layout ? "prospects" : nativeTab] ??
  choice.id;

/** A place between Chats and Files on a person's bar, the phone's dock and web's pinned Spaces. */
export type AvalonBarTab = Exclude<AvalonDockTab, "chats" | "files">;

export type AvalonBarChoice = {
  id: AvalonBarTab;
  title?: string;
  team: boolean;
  layout?: "starter" | "customized";
};

export function avalonBarMiddleTabs(tabs: readonly AvalonDockTab[]): readonly AvalonBarTab[] {
  return tabs.filter((tab): tab is AvalonBarTab => !avalonBarIsFixedTab(tab));
}

/**
 * The tabs list to mutate for a personal pin action: keeps Chats/Files when the active bar
 * already stores custom fixed-tab positions, and stays space-only for legacy bars.
 */
export function avalonBarMutationCurrent(
  bar: AvalonSpaceBar | null | undefined,
  tabs: readonly AvalonDockTab[],
): readonly AvalonDockTab[] {
  const source = bar?.personal.tabs ?? bar?.team.tabs;
  return source?.some(avalonBarIsFixedTab) ? tabs : avalonBarMiddleTabs(tabs);
}

export type AvalonBarPersonalAction =
  | { readonly kind: "toggle"; readonly tab: AvalonBarTab }
  | { readonly kind: "replace"; readonly replace: AvalonBarTab; readonly add: AvalonBarTab }
  | { readonly kind: "swap"; readonly tab: AvalonBarTab; readonly with: AvalonBarTab }
  | { readonly kind: "reset" };

/** Compute a personal bottom-bar mutation without ever touching team defaults. */
export function avalonBarPersonalMutation(input: {
  readonly bar: AvalonSpaceBar | null;
  readonly current: readonly AvalonDockTab[];
  readonly action: AvalonBarPersonalAction;
}) {
  const { bar, current, action } = input;
  if (bar === null) return { kind: "noop" as const };
  const save = (tabs: readonly AvalonDockTab[] | null) => ({
    kind: "save" as const,
    scope: "personal" as const,
    rev: bar.personal.rev,
    tabs,
  });
  if (action.kind === "reset") return save(null);
  if (action.kind === "swap") {
    if (!current.includes(action.tab) || !current.includes(action.with))
      return { kind: "noop" as const };
    const other = (id: AvalonDockTab) => (id === action.tab ? action.with : action.tab);
    return save(current.map((id) => (id === action.tab || id === action.with ? other(id) : id)));
  }
  const tab = action.kind === "toggle" ? action.tab : action.add;
  if (avalonBarIsFixedTab(tab)) return { kind: "noop" as const };
  if (current.includes(tab)) return save(current.filter((id) => id !== tab));
  const removable = avalonBarMiddleTabs(current);
  if (removable.length < 3) {
    return save(
      current.at(-1) === "files" ? [...current.slice(0, -1), tab, "files"] : [...current, tab],
    );
  }
  if (action.kind === "replace" && current.includes(action.replace)) {
    return save(current.map((id) => (id === action.replace ? tab : id)));
  }
  return { kind: "full" as const, current: removable };
}

export { avalonBarIsFixedTab, avalonBarNormalizeTabs, avalonBarOrder };

/** A layout is a preference, never a grant. Resolve names from this viewer's directory. */
export function avalonBarLayout(input: {
  destinations: readonly AvalonDestination[];
  shell: AvalonShell | null | undefined;
  seesClients: boolean;
  bar: AvalonSpaceBar | undefined;
  spaces: readonly AvalonNavigationSpace[];
}) {
  const { destinations, shell, bar, seesClients } = input;
  const choices: AvalonBarChoice[] = [];
  const work = destinations.includes("tasks");
  const places = work ? avalonSpaceDestinations(destinations, input, seesClients) : [];
  let collapseDeals = false;
  let collapseClients = false;
  if (work) {
    collapseClients =
      destinations.includes("clients") &&
      avalonPlaceSpace(input.spaces, "clients", seesClients)?.space === "projects";
    for (const id of places) {
      if (id === "chats" || id === "files") continue;
      if (id === "clients" && collapseClients) {
        continue;
      }
      const layout = avalonPrimaryLayout(input.spaces, id, seesClients);
      const title = layout?.customized
        ? layout.name
        : id === "clients" && avalonSectionRenamed(shell)
          ? avalonSectionName(shell, id)
          : undefined;
      choices.push({
        id,
        team: true,
        ...(title === undefined ? {} : { title }),
        ...(layout ? { layout: layout.customized ? "customized" : "starter" } : {}),
      });
    }
    const clients = seesClients && destinations.includes("clients");
    const hasProspects =
      clients && input.spaces.some((space) => space.id === "prospects" && !space.archived);
    const dealsOn = avalonSectionOn(shell, "deals");
    collapseDeals = hasProspects && dealsOn;
    // A host that lists Tasks draws Prospects as a Space before listing it; Deals opens it there.
    const opensProspects =
      input.spaces.some((space) => space.id === "tasks") &&
      !input.spaces.some((space) => space.id === "prospects");
    if (clients && dealsOn && !hasProspects)
      choices.push({
        id: "deals",
        team: true,
        ...(opensProspects ? { layout: "starter" } : {}),
      });
    for (const space of input.spaces) {
      if (space.archived || avalonPrimarySpace(space.id)) continue;
      if (space.id === "prospects" && !clients) continue;
      choices.push({
        id: `space:${space.id}`,
        title: space.name,
        team: space.shared === true || ["projects", "prospects"].includes(space.id),
      });
    }
  }
  const collapse = { deals: collapseDeals, clients: collapseClients };
  const defaults = avalonBarDefaults(places, shell, collapseClients, []);
  const selected = bar?.personal.tabs ?? bar?.team.tabs ?? defaults;
  const offered = new Map<string, AvalonBarChoice>(choices.map((choice) => [choice.id, choice]));
  const hasFiles = work && destinations.includes("files");
  const normalized = avalonBarNormalizeTabs(avalonBarOrder(selected, collapse), {
    includeFiles: hasFiles,
  });
  const tabs: AvalonDockTab[] = [];
  let spaceCount = 0;
  for (const id of normalized) {
    if (id === "chats") {
      if (!tabs.includes("chats")) tabs.push("chats");
      continue;
    }
    if (id === "files") {
      if (hasFiles && !tabs.includes("files")) tabs.push("files");
      continue;
    }
    const choice = offered.get(id);
    if (choice && spaceCount < 3 && !tabs.includes(choice.id)) {
      tabs.push(choice.id);
      spaceCount += 1;
    }
  }
  return { tabs, defaults, choices, collapse };
}
