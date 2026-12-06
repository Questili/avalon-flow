import { settings, tap } from "./fixtures.ts";
import { paperRule, standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-withdraw-dialog",
  title: "Standing rules: confirm withdrawing the only rule",
  page: "rules",
  covers: [],
  rules: [standingRules(paperRule)],
  steps: [tap(`Edit rule: ${paperRule}`), tap("Remove rule"), tap("Save rules")],
  text: "Withdraw all standing rules?",
});
