import { fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

const problem = "The clinic's decision needs to be recorded first.";
export default fixture({
  id: "work.task-record.note-failed",
  title: "A task note fails without losing the person's text",
  as: "owner",
  covers: [
    "web.task-record-header.failed-asyncresult-isfailure-outcome",
    "phone.task.note.send-failed",
  ],
  open: taskRecord.open,
  steps: [
    {
      do: "type",
      target: "role:textbox:Add a note…",
      value: "The pilot desk can try the slips this week.",
    },
    { do: "tap", target: "role:button:Add note" },
    { do: "scroll", target: problem },
  ],
  rules: [
    rule(
      "kin.work.comment",
      { kind: "fail", error: { _tag: "KinChatError", reason: "invalid_state", message: problem } },
      taskRecord.match,
    ),
  ],
  marker: { text: problem },
});
