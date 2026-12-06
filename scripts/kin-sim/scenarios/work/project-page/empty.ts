import { fixture, phoneOrg } from "../read-states.ts";

export default fixture({
  id: "work.project-page.empty",
  title: "An open project with no tasks or milestones",
  as: "owner",
  covers: [
    "web.project-page.empty-none-next-null",
    "web.project-page.empty-view-milestones-length-0",
    "phone.project.tasks-none",
  ],
  open: { web: "clients?project=P-2", phone: `${phoneOrg}/projects/P-2` },
  steps: [
    { do: "tap", target: "More" },
    { do: "scroll", target: "No milestones yet. Add one, or ask an agent to plan it." },
  ],
  marker: { text: "No milestones yet. Add one, or ask an agent to plan it." },
});
