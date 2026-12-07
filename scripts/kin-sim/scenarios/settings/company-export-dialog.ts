import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-export-dialog",
  title: "Company details: confirm before exporting data",
  page: "company",
  covers: [],
  steps: [tap("Download everything"), scroll('css=[role=dialog] button:text-is("Download")')],
});
