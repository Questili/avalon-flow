import { fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-page.lead",
  title: "The project lead can see and edit the project",
  as: "lead",
  covers: [
    "web.project-page.role-canedit",
    "phone.project.edit",
    "phone.project.summary",
    "phone.project.tasks",
  ],
  open: projectPage.open,
  steps: [{ do: "wait", target: "Lumen Grove patient booking app" }],
  marker: { button: "Edit" },
});
