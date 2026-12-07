import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.milestone.record-empty",
  webStateProof: { kind: "ordinary-state" },
  title: "A milestone that has no linked tasks",
  as: "owner",
  covers: [
    "web.task-record-sheet.empty-view-tasks-length-0",
    "phone.task.milestone-tasks-empty",
    "phone.task.kind-milestone",
  ],
  open: { web: "tasks?task=M-1", phone: `${phoneWork}/M-1` },
  steps: [{ do: "scroll", target: "No tasks under it yet." }],
  marker: { text: "No tasks under it yet." },
});
