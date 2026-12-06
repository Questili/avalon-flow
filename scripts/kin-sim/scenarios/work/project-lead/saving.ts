import { fixture, rule } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

export default fixture({
  id: "work.project-lead.saving",
  title: "A co-owner waits for a project lead change",
  as: "co-owner",
  covers: [
    "web.project-page.pending-3",
    "web.project-page.pending-cancel",
    "web.project-page.pending-4",
  ],
  open: {
    ...projectPage.open,
    phone: `${projectPage.open.phone} (Project → Change lead → Arjun Rao → Make lead)`,
  },
  steps: [
    { do: "tap", target: "role:button:Change" },
    { do: "tap", target: 'css:[role="dialog"] label:has-text("Arjun Rao")' },
    { do: "tap", target: "role:button:Make lead" },
  ],
  rules: [rule("kin.work.updateProject", { kind: "hang" }, { key: "P-1" })],
  marker: { button: "Make lead", disabled: true },
});
