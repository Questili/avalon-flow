import { fixture } from "../read-states.ts";
import steps from "./steps.ts";

export default fixture({
  ...steps,
  id: "work.task-record.done-steps",
  title: "Expand the completed steps on a task",
  covers: ["web.task-record-sheet.status-fold-done-open"],
  steps: [
    { do: "tap", target: "role:button:1 done" },
    { do: "scroll", target: "Read the intake desk's notes" },
  ],
  marker: { text: "Read the intake desk's notes" },
  settle: { text: "Read the intake desk's notes" },
});
