import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-template-open",
  title: "Company details: document template controls",
  page: "company",
  covers: ["web.kin-settings-controls.dialog-3"],
  steps: [tap("Open template: Invoice"), scroll('css=[role=dialog] button:text-is("Done")')],
});
