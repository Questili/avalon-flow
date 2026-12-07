import { fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-page.teammate",
  title: "A project teammate sees the milestone, not Add milestone",
  as: "teammate",
  covers: ["web.project-page.empty-view-milestones-length-0.one", "phone.project.people"],
  open: projectPage.open,
  steps: [
    { do: "tap", target: "More" },
    { do: "scroll", target: "To put a task under a milestone, open the task." },
  ],
  marker: { button: "Add milestone", hidden: true },
});
