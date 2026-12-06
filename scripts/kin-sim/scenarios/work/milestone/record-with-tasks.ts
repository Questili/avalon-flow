import { fixture, phoneWork } from "../read-states.ts";
import { object, shapedAnswer } from "../shaped-answers.ts";

const key = { key: "M-1" };
export default fixture({
  id: "work.milestone.record-with-tasks",
  title: "A milestone with its first task",
  as: "owner",
  covers: ["web.task-record-sheet.empty-view-tasks-length-0.one", "phone.task.milestone-tasks"],
  open: { web: "tasks?task=M-1", phone: `${phoneWork}/M-1` },
  setup: shapedAnswer("owner", "kin.work.get", key, key, async (milestone, sim) => {
    const task = object(await sim.rpc("owner", "kin.work.get", { key: "W-1" }));
    return { ...milestone, tasks: [{ ...task, title: "Pilot the appointment slips at one desk" }] };
  }),
  steps: [{ do: "scroll", target: "Pilot the appointment slips at one desk" }],
  marker: { text: "Pilot the appointment slips at one desk" },
});
