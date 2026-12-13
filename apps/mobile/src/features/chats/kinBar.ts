import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import {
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
import type { KinShell, KinSpaceBar } from "@t3tools/contracts";

type Choice = {
  id: Exclude<KinDockTab, "chats" | "files">;
  title?: string;
  team: boolean;
  layout?: "starter" | "customized";
};

/** Older bars could pin both the full view and its Space. Keep the first position. */
export function kinBarOrder(order: readonly string[]) {
  return [
    ...new Set(
      order.map((tab) => (tab.startsWith("space:") ? (kinPrimarySpace(tab.slice(6)) ?? tab) : tab)),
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
  const choices: Choice[] = [];
  const defaults: KinDockTab[] = [];
  const work = destinations.includes("tasks");
  if (work) {
    for (const id of destinations) {
      if (id === "chats" || id === "files") continue;
      const layout = id === "clients" && !seesClients ? null : kinPrimaryLayout(input.spaces, id);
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
    if (clients && kinSectionOn(shell, "deals")) choices.push({ id: "deals", team: true });
    for (const space of input.spaces) {
      if (space.archived || kinPrimarySpace(space.id)) continue;
      if (space.id === "prospects" && !clients) continue;
      if (space.id === "projects" && !destinations.includes("clients")) continue;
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
  const selected = bar?.personal.tabs ?? bar?.team.tabs ?? defaults;
  const offered = new Map<string, Choice>(choices.map((choice) => [choice.id, choice]));
  const tabs: KinDockTab[] = ["chats"];
  for (const id of kinBarOrder(selected)) {
    const choice = offered.get(id);
    if (choice && tabs.length < 4 && !tabs.includes(choice.id)) tabs.push(choice.id);
  }
  if (work && destinations.includes("files")) tabs.push("files");
  return { tabs, defaults, choices };
}
