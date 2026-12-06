import type { PhoneOverride } from "./chat-shell.ts";

const tasks = "kin/{environmentId}/{orgId}/work?show=tasks";

export const workAndAboutOverrides: Readonly<Record<string, PhoneOverride | undefined>> = {
  "work.tasks.seeded": {
    route: tasks,
    witness: { text: "Design the booking flow screens", inViewport: true },
  },
  "work.tasks.loading": {
    route: tasks,
    witness: { text: "Loading Tasks", rendered: { host: "ActivityIndicatorView" } },
    ruleHits: ["work.kin.work.list.hang"],
  },
  "work.tasks.busy": {
    route: tasks,
    settle: "idle",
    witness: { text: "Couldn't load tasks", exact: true, inViewport: true },
    ruleHits: ["work.kin.work.list.fail"],
  },
  "work.tasks.refused-device": {
    route: tasks,
    witness: { text: "This device isn't allowed to do that." },
    ruleHits: ["work.kin.work.list.fail"],
  },
  "settings.phone-about": {
    route: "settings/about",
    witness: { text: "Running update:", alongside: [{ text: "Version" }, { text: "Legal" }] },
  },
};
