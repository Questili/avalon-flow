import { fixture, type Fixture } from "../read-states.ts";
import { tasks } from "../surfaces.ts";

const team = { do: "tap", target: 'css:button[aria-label^="Team,"]' } as const;
const filter = { do: "tap", target: "role:button:Filter" } as const;

export function taskFilter(state: "menu" | "grouped" | "closed" | "no-match") {
  const base = {
    id: `work.task-filter.${state}`,
    title: `Task filter: ${state}`,
    as: "owner",
    open: tasks.open,
  } as const;
  if (state === "menu")
    return fixture({
      ...base,
      covers: [
        "web.work-shared-parts-notices-load-failed.menu",
        "web.work-shared-parts-notices-load-failed.variant-group-long",
        "web.work-shared-parts-notices-load-failed.menu-2",
        "phone.tasks.filter-menu",
      ],
      steps: [team, filter],
      marker: { text: "Only show" },
    });
  if (state === "grouped")
    return fixture({
      ...base,
      covers: ["phone.tasks.grouped-chip", "phone.tasks.grouped-person"],
      open: {
        ...tasks.open,
        phone: `${tasks.open.phone} (Tasks → Team → Filter → Group by project)`,
      },
      steps: [
        team,
        filter,
        { do: "tap", target: "Group by" },
        { do: "tap", target: 'css:[role=menuitemradio]:has-text("Project")' },
      ],
      marker: { text: "Grouped by project" },
    });
  if (state === "closed")
    return fixture({
      ...base,
      covers: ["phone.tasks.closed-view"],
      open: { ...tasks.open, phone: `${tasks.open.phone} (Tasks → Filter → Closed)` },
      steps: [filter, { do: "tap", target: 'css:[role=menuitemradio]:has-text("Done")' }],
      marker: { text: "Nothing closed yet" },
    });
  const text = "zinniapilot";
  const steps = [
    { do: "type", target: "role:searchbox:Search tasks", value: text },
  ] as const satisfies Fixture["steps"];
  return fixture({
    ...base,
    covers: ["phone.tasks.search-empty"],
    open: { ...tasks.open, phone: `${tasks.open.phone} (Search tasks for ${text})` },
    steps,
    marker: { text: `Nothing matches “${text}”` },
  });
}
