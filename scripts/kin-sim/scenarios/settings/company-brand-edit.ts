import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-brand-edit",
  title: "Company details: brand settings, font, colours and sample",
  page: "company",
  covers: [],
  steps: [tap('css=section[aria-label="Brand"] button:text-is("Edit")')],
  text: "Edit brand",
});
