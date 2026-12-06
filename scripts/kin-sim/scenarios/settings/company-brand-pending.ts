import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "company-brand-pending",
  title: "Company details: brand save pending",
  page: "company",
  covers: [],
  rules: [held("kin.work.setCompanyProfile")],
  steps: [
    tap('css=section[aria-label="Brand"] button:text-is("Edit")'),
    type("Footer line", "Ambermill Paper Catalogue | Archive copy"),
    tap("Save brand"),
    scroll('css=[role=dialog] button:text-is("Saving…"):disabled'),
  ],
});
