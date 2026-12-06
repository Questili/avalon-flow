import { fixture, phoneWork } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";

const key = "W-4";
export default fixture({
  id: "work.task-record.repeat-read-only",
  title: "A teammate can read a repeat but cannot change it",
  as: "teammate",
  open: { web: `tasks?task=${key}`, phone: `${phoneWork}/${key} (More)` },
  covers: ["web.task-record-sheet.loading-change-null-view-can-repeat-true-view-closed"],
  setup: shapedAnswer("teammate", "kin.work.get", { key }, { key }, (item) => ({
    ...item,
    repeat: { every: "days", days: 7 },
  })),
  steps: [
    { do: "tap", target: "role:button:More With, project, client and more" },
    { do: "scroll", target: "Every week" },
  ],
  marker: { text: "Every week" },
});
