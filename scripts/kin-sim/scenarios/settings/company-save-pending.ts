import { held, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "company-save-pending",
  title: "Company details: save is still pending",
  page: "company",
  covers: [
    "web.kin-settings-controls.pending-kin-settings-copy-cancel",
    "web.kin-settings-controls.pending-kin-settings-copy-saving",
  ],
  rules: [held("kin.work.setCompanyProfile")],
  steps: [
    tap('css=section[aria-label="Company"] button:has-text("Edit")'),
    type("Legal name", "Ambermill Paper Studio"),
    tap("Save details"),
  ],
  text: "Saving…",
});
