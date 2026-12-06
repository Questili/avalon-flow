import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-export-pending",
  title: "Company details: preparing the download link",
  page: "company",
  covers: [],
  rules: [held("kin.work.exportLink")],
  steps: [
    tap("Download everything"),
    tap('css=[role=dialog] button:text-is("Download")'),
    scroll('css=[role=dialog] button:text-is("Download"):disabled'),
  ],
});
