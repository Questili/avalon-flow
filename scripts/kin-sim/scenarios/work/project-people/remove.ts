import { fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-people.remove",
  title: "Confirm taking Zoya off a project",
  as: "owner",
  covers: ["web.project-people.variant-removing-row-key"],
  open: projectPage.open,
  steps: [
    { do: "tap", target: "role:button:Take Zoya Sheikh off" },
    { do: "scroll", target: "Take Zoya Sheikh off this project?" },
  ],
  marker: { text: "Take Zoya Sheikh off this project?" },
});
