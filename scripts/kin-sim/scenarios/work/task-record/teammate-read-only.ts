import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.task-record.teammate-read-only",
  title: "A teammate sees a task another member owns without edit permission",
  as: "teammate",
  covers: [
    "web.task-record-sheet.loading-status-null-change-null",
    "web.share-with-teammates-row.loading-props-onmark-null",
    "phone.task.read-only",
  ],
  open: { web: "tasks?task=W-4", phone: `${phoneWork}/W-4` },
  steps: [
    { do: "wait", target: "Set up the appointments API" },
    { do: "tap", target: "role:button:More With, project, client and more" },
  ],
  marker: { button: "Edit the brief", hidden: true },
});
