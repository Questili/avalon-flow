import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "company-save-failed",
  title: "Company details: save failed, draft stays open",
  page: "company",
  covers: ["web.kin-settings-controls.banner-error"],
  rules: [failed("kin.work.setCompanyProfile")],
  steps: [
    tap('css=section[aria-label="Company"] button:has-text("Edit")'),
    type("Legal name", "Ambermill Paper Studio"),
    tap("Save details"),
  ],
  text: "That didn't go through. Avalon Flow isn't answering right now. Try again in a moment.",
});
