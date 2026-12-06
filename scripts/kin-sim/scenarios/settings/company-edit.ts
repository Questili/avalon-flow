import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-edit",
  title: "Company details: edit the seeded company",
  page: "company",
  covers: [
    "web.kin-settings-controls.dialog",
    "web.kin-settings-controls.dialog-2",
    "web.kin-settings-controls.failed-props-problem-null",
  ],
  steps: [tap('css=section[aria-label="Company"] button:has-text("Edit")')],
  text: "Edit company details",
});
