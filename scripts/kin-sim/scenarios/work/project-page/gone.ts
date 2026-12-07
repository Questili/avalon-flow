import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.project-page.gone",
  webStateProof: {
    kind: "ordinary-state",
    contrast: {
      route: "clients?project=P-1",
      ready: { target: "text:Lumen Grove patient booking app", scroll: true },
    },
  },
  title: "Project: a link to a missing project",
  covers: ["web.project-page.notice-kin-project-gone"],
  as: "owner",
  open: { web: "clients?project=P-999999", phone: `${phoneWork}/projects/P-999999` },
  marker: { text: "This project isn't here any more" },
});
