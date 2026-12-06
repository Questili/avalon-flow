import { failed, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "company-brand-failed",
  title: "Company details: brand save failed",
  page: "company",
  covers: [],
  rules: [failed("kin.work.setCompanyProfile")],
  steps: [
    tap('css=section[aria-label="Brand"] button:text-is("Edit")'),
    type("Footer line", "Ambermill Paper Catalogue | Archive copy"),
    tap("Save brand"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
