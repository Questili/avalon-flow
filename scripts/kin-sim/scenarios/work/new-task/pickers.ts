import { fixture, type Fixture } from "../read-states.ts";
import { tasks } from "../surfaces.ts";

export function newTaskPicker(state: "owner" | "date" | "repeat" | "with") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:New task" },
    {
      do: "type",
      target: "role:textbox:What needs doing",
      value: "Check the pilot clinic's sign-in cards",
    },
  ];
  if (state === "owner") steps.push({ do: "tap", target: "role:button:Give it to: You" });
  else if (state === "date") steps.push({ do: "tap", target: "role:button:Due" });
  else
    steps.push(
      { do: "tap", target: 'css:[role="dialog"] button[aria-expanded=false]:has-text("More")' },
      { do: "tap", target: state === "repeat" ? "role:combobox:Repeats" : "role:button:With" },
    );
  return fixture({
    id: `work.new-task.picker-${state}`,
    title: `New task: pick ${state === "with" ? "collaborators" : state}`,
    covers: {
      owner: ["web.new-task-dialog.menu-kin-people-picker-agentstarts", "phone.task-new.ready"],
      date: ["web.new-task-dialog.popover"],
      repeat: ["web.new-task-dialog.popover-kin-work-repeat-never"],
      with: ["web.new-task-dialog.menu-kin-task-with-full", "phone.task-new.people"],
    }[state],
    as: "owner",
    open: { ...tasks.open, phone: `${tasks.open.phone} (Tasks → New task)` },
    steps,
    marker:
      state === "date"
        ? { button: "Go to the Next Month" }
        : { text: state === "repeat" ? "Every week" : "Dev Malhotra" },
  });
}
