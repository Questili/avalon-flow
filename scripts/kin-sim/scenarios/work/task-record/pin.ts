import { fixture } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.pin",
  title: "Choose where a task will stay pinned",
  as: "owner",
  covers: ["web.task-record-sheet.variant-pinning", "phone.task.pin-sheet"],
  open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Task → Pin to a chat)` },
  steps: [
    { do: "tap", target: "role:button:More" },
    { do: "tap", target: "Pin to a chat" },
  ],
  marker: { text: "Pin to a chat", inDialog: true },
});
