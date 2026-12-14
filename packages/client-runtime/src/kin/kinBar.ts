import type { KinDockTab } from "./kinJoin.ts";
import {
  kinPlaceSpace,
  kinSpaceDestinations,
  kinPrimaryLayout,
  kinPrimarySpace,
  type KinDestination,
  type KinNavigationSpace,
} from "./kinNavigation.ts";
import {
  kinListSections,
  kinPlaceInDock,
  kinSectionName,
  kinSectionOn,
  kinSectionRenamed,
} from "./kinShell.ts";
import type { KinShell, KinSpaceBar } from "@t3tools/contracts";
import { msg } from "gt-i18n";

/** The bar's words that the phone's editor and the web sidebar's menu both say. */
export const KIN_BAR_COPY = {
  followTeam: msg("Use team default"),
  restoreOriginal: msg("Restore original order"),
} as const;

export const KIN_DEALS_TAB = msg("Deals");
/** What Deals goes by while it opens the starter Prospects Space (`kinBarChoiceTitle`). */
export const KIN_PROSPECTS_NAME = msg("Prospects");

export const KIN_DOCK_PLACES = {
  chats: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  tasks: msg({ context: "navigation tab, the team's tasks" })`Tasks`,
  money: msg({ context: "navigation tab, the company's money" })`Money`,
  clients: msg({ context: "navigation tab, the company's clients" })`Clients`,
  files: msg({ context: "navigation tab, the company's files" })`Files`,
  deals: KIN_DEALS_TAB,
};

/** A choice's name: its own, else its tab's; Deals opening the starter Prospects is Prospects. */
export const kinBarChoiceTitle = (
  choice: Pick<KinBarChoice, "id" | "title" | "layout">,
  labels: Readonly<Record<string, string>>,
  nativeTab: string,
) =>
  choice.title ??
  labels[choice.id === "deals" && choice.layout ? "prospects" : nativeTab] ??
  choice.id;

/** A place between Chats and Files on a person's bar, the phone's dock and web's pinned Spaces. */
export type KinBarTab = Exclude<KinDockTab, "chats" | "files">;

export type KinBarChoice = {
  id: KinBarTab;
  title?: string;
  team: boolean;
  layout?: "starter" | "customized";
};

export function kinBarMiddleTabs(tabs: readonly KinDockTab[]): readonly KinBarTab[] {
  return tabs.filter((tab): tab is KinBarTab => tab !== "chats" && tab !== "files");
}

export type KinBarPersonalAction =
  | { readonly kind: "toggle"; readonly tab: KinBarTab }
  | { readonly kind: "replace"; readonly replace: KinBarTab; readonly add: KinBarTab }
  | { readonly kind: "swap"; readonly tab: KinBarTab; readonly with: KinBarTab }
  | { readonly kind: "reset" };

/** Compute a personal bottom-bar mutation without ever touching team defaults. */
export function kinBarPersonalMutation(input: {
  readonly bar: KinSpaceBar | null;
  readonly current: readonly KinBarTab[];
  readonly action: KinBarPersonalAction;
}) {
  const { bar, current, action } = input;
  if (bar === null) return { kind: "noop" as const };
  const save = (tabs: readonly KinBarTab[] | null) => ({
    kind: "save" as const,
    scope: "personal" as const,
    rev: bar.personal.rev,
    tabs,
  });
  if (action.kind === "reset") return save(null);
  if (action.kind === "swap") {
    if (!current.includes(action.tab) || !current.includes(action.with))
      return { kind: "noop" as const };
    const other = (id: KinBarTab) => (id === action.tab ? action.with : action.tab);
    return save(current.map((id) => (id === action.tab || id === action.with ? other(id) : id)));
  }
  const tab = action.kind === "toggle" ? action.tab : action.add;
  if (current.includes(tab)) return save(current.filter((id) => id !== tab));
  if (current.length < 3) return save([...current, tab]);
  if (action.kind === "replace" && current.includes(action.replace)) {
    return save(current.map((id) => (id === action.replace ? tab : id)));
  }
  return { kind: "full" as const, current };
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
  spaces: readonly KinNavigationSpace[];
  lists: readonly { list: string; name: string }[];
}) {
  const { destinations, shell, bar, seesClients } = input;
  const choices: KinBarChoice[] = [];
  const defaults: KinDockTab[] = [];
  const work = destinations.includes("tasks");
  let collapseDeals = false;
  let collapseClients = false;
  if (work) {
    collapseClients =
      destinations.includes("clients") &&
      kinPlaceSpace(input.spaces, "clients", seesClients)?.space === "projects";
    for (const id of kinSpaceDestinations(destinations, input, seesClients)) {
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
  const offered = new Map<string, KinBarChoice>(choices.map((choice) => [choice.id, choice]));
  const tabs: KinDockTab[] = ["chats"];
  for (const id of kinBarOrder(selected, collapse)) {
    const choice = offered.get(id);
    if (choice && tabs.length < 4 && !tabs.includes(choice.id)) tabs.push(choice.id);
  }
  if (work && destinations.includes("files")) tabs.push("files");
  return { tabs, defaults, choices, collapse };
}
