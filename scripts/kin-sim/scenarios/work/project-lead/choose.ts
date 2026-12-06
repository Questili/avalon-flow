import { fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-lead.choose",
  title: "Choose who leads the project",
  as: "owner",
  covers: [
    "web.project-page.role-choosinglead",
    "web.project-page.sheet-kin-project-lead-choose",
    "phone.project-lead.pick",
  ],
  open: {
    ...projectPage.open,
    phone: `${projectPage.open.phone} (Project → Project lead → Change)`,
  },
  steps: [{ do: "tap", target: "role:button:Change" }],
  marker: { inDialog: true, text: "Choose the project lead" },
});
