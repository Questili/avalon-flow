import { fixture, failureAction, type Fixture, phoneWork, rule } from "../read-states.ts";

const form = {
  as: "owner",
  open: { web: "tasks", phone: `${phoneWork}?show=tasks (Tasks → Add → New task)` },
} as const;
const openTaskForm = [
  { do: "tap", target: "role:button:New task" },
] as const satisfies Fixture["steps"];
const makeTask = [
  ...openTaskForm,
  {
    do: "type",
    target: "role:textbox:What needs doing",
    value: "Check the clinic's pilot signage",
  },
  { do: "tap", target: "role:button:Add task" },
] as const satisfies Fixture["steps"];

export function taskForm(state: "empty" | "saving" | "failed") {
  const shared = { ...form, id: `work.new-task.${state}`, title: `New task: ${state}` };
  if (state === "empty")
    return fixture({
      ...shared,
      covers: [
        "web.new-task-dialog.dialog",
        "web.new-task-dialog.dialog-2",
        "phone.task-new.empty",
      ],
      steps: openTaskForm,
      marker: { text: "What needs doing", inDialog: true },
    });
  if (state === "saving")
    return fixture({
      ...shared,
      covers: [
        "web.new-task-dialog.pending-kin-work-new-copy-submit",
        "web.new-task-dialog.pending-kin-work-new-copy-submit-2",
        "phone.task-new.saving",
      ],
      rules: [rule("kin.work.create", { kind: "hang" })],
      steps: makeTask,
      marker: { button: "Add task", disabled: true },
    });
  return fixture({
    ...shared,
    covers: ["web.new-task-dialog.banner-error", "phone.task-new.problem"],
    rules: [rule("kin.work.create", failureAction("kin.work.create", "busy"))],
    steps: makeTask,
    marker: {
      text: "Couldn't add that task. Avalon Flow isn't answering right now. Try again in a moment.",
    },
  });
}
