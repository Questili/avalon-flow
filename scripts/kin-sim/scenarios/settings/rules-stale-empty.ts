import { settings, tap, type } from "./fixtures.ts";
import { paperRule, staleRules, standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-stale-empty",
  title: "Standing rules: co-owner changed the rules while editing",
  page: "rules",
  covers: ["web.settings-standing-rules.empty-empty"],
  rules: [standingRules(""), staleRules],
  steps: [tap("Add rule"), type("Rule", paperRule), tap("Save rules")],
  text: "There are no standing rules now.",
});
