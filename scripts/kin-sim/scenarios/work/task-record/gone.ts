import { fixture, failureAction, rule, phoneWork } from "../read-states.ts";

const key = "W-999999";

export default fixture({
  id: "work.task-record.gone",
  title: "A task link names a missing or unshared record",
  as: "owner",
  covers: ["phone.task.gone"],
  open: { web: `tasks?task=${key}`, phone: `${phoneWork}/${key}` },
  rules: [rule("kin.work.get", failureAction("kin.work.get", "gone"), { key })],
  marker: { text: "This task doesn't exist or isn't shared with you." },
});
