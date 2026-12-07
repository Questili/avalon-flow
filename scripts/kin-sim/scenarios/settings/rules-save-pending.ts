import { held, scroll, settings, tap, type } from "./fixtures.ts";
import { paperRule, standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-save-pending",
  title: "Standing rules: new rule save held",
  page: "rules",
  covers: ["web.settings-standing-rules.pending"],
  rules: [standingRules(""), held("kin.memory.saveRules")],
  steps: [
    tap("Add rule"),
    type("Rule", paperRule),
    tap("Save rules"),
    scroll('css=button:text-is("Saving…")'),
  ],
});
