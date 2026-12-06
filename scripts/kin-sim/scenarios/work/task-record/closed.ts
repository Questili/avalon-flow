import { fixture } from "../read-states.ts";
import { shapedAnswer, object } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.closed",
  title: "Closed task offers to reopen",
  as: "owner",
  covers: ["phone.task.closed"],
  open: taskRecord.open,
  setup: shapedAnswer("owner", taskRecord.method, taskRecord.match, taskRecord.match, (item) => ({
    ...item,
    state: "done",
    closedAt: "2026-12-06T09:00:00.000Z",
    can: { ...object(item.can), states: ["open"] },
  })),
  marker: { button: "Reopen" },
});
