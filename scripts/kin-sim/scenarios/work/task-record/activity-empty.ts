import { fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const empty = "Nothing has happened here yet.";
export default fixture({
  id: "work.task-record.activity-empty",
  title: "Task Activity with no notes or recorded changes",
  covers: [
    "web.task-record-header.empty-fold-lines-length-0-local-sending-length-0",
    "phone.task.activity-empty",
  ],
  as: "owner",
  open: taskRecord.open,
  setup: shapedAnswer("owner", taskRecord.method, taskRecord.match, taskRecord.match, (item) => ({
    ...item,
    changes: [],
    comments: [],
    olderComments: false,
  })),
  steps: [{ do: "scroll", target: empty }],
  marker: { text: empty },
});
