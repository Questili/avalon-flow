import { scroll, settings, tap, type } from "./fixtures.ts";
import { paperRule, standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-new-line",
  title: "Standing rules: typing a first rule",
  page: "rules",
  covers: ["web.settings-standing-rules.first-run-editing-line-new"],
  rules: [standingRules("")],
  steps: [tap("Add rule"), type("Rule", paperRule), scroll('css=[aria-label="Rule"]')],
});
