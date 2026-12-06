import { fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.note-sending",
  title: "A task note is held while sending",
  as: "owner",
  covers: ["web.task-record-header.loading-note-status-sending", "phone.task.note.sending"],
  open: taskRecord.open,
  steps: [
    {
      do: "type",
      target: "role:textbox:Add a note…",
      value: "The paper slips are ready for the pilot desk to try.",
    },
    { do: "tap", target: "role:button:Add note" },
    { do: "scroll", target: "· Sending…" },
  ],
  rules: [rule("kin.work.comment", { kind: "hang" }, taskRecord.match)],
  marker: { text: "· Sending…" },
});
