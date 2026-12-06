import { fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.steps",
  title: "Task with a brief, urgent flag and ten steps",
  as: "owner",
  covers: [
    "web.task-record-sheet.variant-view-urgent-view-closed",
    "web.task-record-sheet.variant-brief-words",
    "phone.task.urgent",
    "phone.task.steps",
    "phone.task.brief",
    "phone.task.kind-task",
    "phone.task.status-chips",
  ],
  open: taskRecord.open,
  setup: shapedAnswer("owner", taskRecord.method, taskRecord.match, taskRecord.match, (item) => ({
    ...item,
    urgent: true,
    notes:
      "Leave enough room on the printed appointment slips for staff to write a second phone number. Test the flow with the pilot clinic before sending it to the rest of the studio.",
    checklist: [
      { title: "Read the intake desk's notes", done: true },
      { title: "Print the draft appointment slips", done: false },
      { title: "Confirm who takes calls after 6 pm", done: false },
      { title: "Check the booking link on an old phone", done: false },
      { title: "Try an appointment for a returning patient", done: false },
      { title: "Try an appointment for a first-time patient", done: false },
      { title: "Confirm the wording on rescheduling", done: false },
      { title: "List the questions staff cannot answer", done: false },
      { title: "Give the pilot clinic one afternoon to try it", done: false },
      { title: "Bring the paper comments to the studio", done: false },
    ],
  })),
  marker: { text: "Print the draft appointment slips" },
});
