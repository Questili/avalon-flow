import { fixture, rule } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-people.add-pending",
  title: "Putting someone on a project is pending",
  as: "owner",
  covers: [
    "web.project-people.pending-2",
    "web.project-people.pending-cancel",
    "web.project-people.pending-3",
  ],
  open: {
    ...projectPage.open,
    phone: `${projectPage.open.phone} (Project → People → Add people → Meera Iyer)`,
  },
  steps: [
    { do: "tap", target: "role:button:Add people" },
    { do: "tap", target: "Meera Iyer" },
    { do: "tap", target: "role:button:Add 1" },
  ],
  rules: [rule("kin.work.projectPeople", { kind: "hang" }, { key: "P-1" })],
  marker: { button: "Add 1", disabled: true },
});
