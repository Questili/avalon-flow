import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-template-preview-failed",
  title: "Company details: previewing an invoice template failed",
  page: "company",
  covers: [],
  rules: [failed("kin.docs.render")],
  steps: [
    tap("Open template: Invoice"),
    tap("Preview"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
