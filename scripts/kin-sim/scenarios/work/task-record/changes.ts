import { failureAction, fixture, type Fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

const edit = [
  { do: "tap", target: "role:button:Edit the brief" },
] as const satisfies Fixture["steps"];
const submit = [
  ...edit,
  {
    do: "type",
    target: "role:textbox:Title",
    value: "Design the pilot clinic's booking flow screens",
  },
  { do: "tap", target: "role:button:Save" },
] as const satisfies Fixture["steps"];

export function taskChange(state: "editing" | "saving" | "refused") {
  const base = {
    id: `work.task-record.${state}`,
    title: `Task edit: ${state}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Task → Edit)` },
  } as const;
  if (state === "editing")
    return fixture({
      ...base,
      covers: ["phone.task.editing"],
      steps: edit,
      marker: { button: "Save", disabled: false },
    });
  if (state === "saving")
    return fixture({
      ...base,
      covers: [
        "web.task-record-sheet.loading-saving",
        "web.task-record-sheet.pending-kin-work-copy-cancel-2",
        "web.task-record-sheet.pending-kin-work-copy-save",
        "phone.task.edit-saving",
      ],
      rules: [rule("kin.work.update", { kind: "hang" }, taskRecord.match)],
      steps: submit,
      marker: { button: "Save", disabled: true },
    });
  return fixture({
    ...base,
    covers: ["web.task-record-sheet.banner-default", "phone.task.notice-failed"],
    rules: [rule("kin.work.update", failureAction("kin.work.update", "refused"), taskRecord.match)],
    steps: submit,
    marker: { text: "This view isn't shared with you." },
  });
}
