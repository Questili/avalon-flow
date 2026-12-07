import { scroll, settings, tap } from "./fixtures.ts";
import { paperRule, standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-edit-existing",
  title: "Standing rules: edit an existing rule inline",
  page: "rules",
  covers: ["web.settings-standing-rules.variant-editing-null-editing-line-row-line"],
  rules: [standingRules(paperRule)],
  steps: [tap(`Edit rule: ${paperRule}`), scroll('css=input[aria-label="Rule"]')],
});
