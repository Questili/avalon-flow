import { fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.notes-older-host",
  title: "Task activity on a host that cannot count earlier notes",
  as: "owner",
  open: taskRecord.open,
  covers: ["web.task-record-header.older-server"],
  setup: shapedAnswer("owner", taskRecord.method, taskRecord.match, taskRecord.match, (item) => {
    const { olderCommentCount: _count, ...base } = item;
    return { ...base, olderComments: true };
  }),
  steps: [{ do: "scroll", target: "role:button:Show earlier notes" }],
  marker: { button: "Show earlier notes" },
});
