import { scroll, settings } from "./fixtures.ts";
import { paperRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-search",
  title: "Standing rules: a searchable list with 32 lines",
  page: "rules",
  covers: [
    "web.settings-standing-rules.variant-view-searchable",
    "web.settings-standing-rules.variant-view-searchable-2",
  ],
  rules: [paperRules],
  steps: [scroll('css=input[aria-label="Search rules"]')],
});
