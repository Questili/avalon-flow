import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinDestination } from "@t3tools/client-runtime/kin/kinNavigation";
import {
  kinListSections,
  kinPlaceInDock,
  kinSectionName,
  kinSectionOn,
  kinSectionRenamed,
} from "@t3tools/client-runtime/kin/kinShell";
import type { KinShell, KinSpaceBar } from "@t3tools/contracts";

type Choice = { id: Exclude<KinDockTab, "chats" | "files">; title?: string; team: boolean };

/** A layout is a preference, never a grant. Resolve names from this viewer's directory. */
export function kinBarLayout(input: {
  destinations: readonly KinDestination[];
  shell: KinShell | null | undefined;
  seesClients: boolean;
  bar: KinSpaceBar | undefined;
  spaces: readonly { id: string; name: string }[];
  lists: readonly { list: string; name: string }[];
}) {
  const { destinations, shell, bar, seesClients } = input;
  const choices: Choice[] = [];
  const defaults: KinDockTab[] = [];
  const work = destinations.includes("tasks");
  if (work) {
    for (const id of destinations) {
      if (id === "chats" || id === "files") continue;
      choices.push(
        id === "clients" && kinSectionRenamed(shell)
          ? { id, team: true, title: kinSectionName(shell, id) }
          : { id, team: true },
      );
      if (id === "tasks" || kinPlaceInDock(shell, id)) defaults.push(id);
    }
    const clients = seesClients && destinations.includes("clients");
    if (clients && kinSectionOn(shell, "deals")) choices.push({ id: "deals", team: true });
    for (const space of input.spaces) {
      if (space.id === "prospects" && !clients) continue;
      choices.push({ id: `space:${space.id}`, title: space.name, team: space.id === "prospects" });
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
  for (const id of selected) {
    const choice = offered.get(id);
    if (choice && tabs.length < 4 && !tabs.includes(choice.id)) tabs.push(choice.id);
  }
  if (work && destinations.includes("files")) tabs.push("files");
  return { tabs, defaults, choices };
}
