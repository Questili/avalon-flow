import { fixture } from "../read-states.ts";
import { object, shapedAnswer } from "../shaped-answers.ts";
import { projectPage } from "../surfaces.ts";

const key = { key: "P-1" };
export default fixture({
  id: "work.project-people.add-private",
  title: "Adding someone to a private project explains what they can see",
  as: "owner",
  covers: ["web.project-people.sheet-kin-project-people-privatedetail"],
  open: { ...projectPage.open, phone: `${projectPage.open.phone} (Project → People → Add people)` },
  setup: shapedAnswer("owner", projectPage.method, key, key, (page) => ({
    ...page,
    project: { ...object(page.project), sensitive: true },
  })),
  steps: [{ do: "tap", target: "role:button:Add people" }],
  marker: {
    text: "People on a private project see its tasks and milestones, not its page or docs, and are told they were added. Taken off, its tasks leave their list at once.",
    inDialog: true,
  },
});
