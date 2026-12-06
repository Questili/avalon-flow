import { fixture } from "../read-states.ts";
import { tasks } from "../surfaces.ts";

export default fixture({
  id: "work.tasks.seeded",
  title: "Tasks: the studio's open workload",
  covers: ["phone.tasks.many", "phone.tasks.add"],
  as: "owner",
  open: tasks.open,
  marker: { text: "Design the booking flow screens" },
});
