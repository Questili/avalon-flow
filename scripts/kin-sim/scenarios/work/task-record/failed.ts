import { fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

export default fixture({
  id: "work.task-record.failed",
  title: "Task record read fails",
  as: "owner",
  covers: ["phone.task.failed"],
  open: taskRecord.open,
  rules: [
    rule(
      taskRecord.method,
      { kind: "defect", message: "The task read did not complete." },
      taskRecord.match,
    ),
  ],
  marker: { text: "Couldn't load this task" },
});
