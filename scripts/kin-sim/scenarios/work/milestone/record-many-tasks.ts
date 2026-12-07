import { fixture, phoneWork } from "../read-states.ts";
import { object, shapedAnswer } from "../shaped-answers.ts";

const key = { key: "M-1" };
const taskName = (n: number) =>
  `Clinic desk ${n}: measure how long it takes to file a paper appointment slip`;

export default fixture({
  id: "work.milestone.record-many-tasks",
  title: "A milestone with 100 linked tasks",
  as: "owner",
  covers: ["web.task-record-sheet.empty-view-tasks-length-0.huge"],
  open: { web: "tasks?task=M-1", phone: `${phoneWork}/M-1 (Tasks)` },
  setup: shapedAnswer("owner", "kin.work.get", key, key, async (milestone, sim) => {
    const task = object(await sim.rpc("owner", "kin.work.get", { key: "W-1" }));
    return {
      ...milestone,
      tasks: Array.from({ length: 100 }, (_, index) => ({
        ...task,
        key: `W-${801 + index}`,
        recordId: `rec_sim_milestone_item_${index}`,
        title: taskName(index + 1),
      })),
    };
  }),
  steps: [{ do: "scroll", target: taskName(100) }],
  marker: { text: taskName(100) },
});
