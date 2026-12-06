import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "company-export-failed",
  title: "Company details: could not prepare the download",
  page: "company",
  covers: [],
  rules: [failed("kin.work.exportLink")],
  steps: [
    tap("Download everything"),
    tap('css=[role=dialog] button:text-is("Download")'),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
