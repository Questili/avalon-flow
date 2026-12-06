import { fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-people.add",
  title: "Pick someone to put on a project",
  as: "owner",
  covers: ["web.project-people.variant-adding", "phone.project-people.picker"],
  open: { ...projectPage.open, phone: `${projectPage.open.phone} (Project → People → Add people)` },
  steps: [{ do: "tap", target: "role:button:Add people" }],
  marker: { inDialog: true, text: "Add people" },
});
