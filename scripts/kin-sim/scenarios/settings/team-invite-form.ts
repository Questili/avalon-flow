import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-invite-form",
  title: "Team: add a teammate form",
  page: "team",
  covers: [
    "web.add-teammate-dialog.dialog",
    "web.add-teammate-dialog.variant-props-state-stage-name",
    "web.add-teammate-dialog.dialog-kin-team-add-copy-title",
  ],
  steps: [tap("Add teammate")],
  text: "Add a teammate",
});
