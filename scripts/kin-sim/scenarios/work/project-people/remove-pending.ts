import { fixture, rule } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-people.remove-pending",
  title: "Removing a project member is pending",
  as: "owner",
  covers: ["web.project-people.pending-kin-project-people-cancel", "web.project-people.pending"],
  open: projectPage.open,
  rules: [rule("kin.work.projectPeople", { kind: "hang" }, { key: "P-1" })],
  steps: [
    { do: "tap", target: "role:button:Take Zoya Sheikh off" },
    { do: "tap", target: "role:button:Take Zoya Sheikh off" },
    { do: "scroll", target: "Take Zoya Sheikh off this project?" },
  ],
  marker: { button: "Take Zoya Sheikh off", disabled: true },
});
