import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.project-page.gone",
  title: "Project: a link to a missing project",
  covers: ["web.project-page.notice-kin-project-gone"],
  as: "owner",
  open: { web: "clients?project=P-999999", phone: `${phoneWork}/projects/P-999999` },
  marker: { text: "This project isn't here any more" },
});
