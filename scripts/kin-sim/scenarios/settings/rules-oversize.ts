import { settings } from "./fixtures.ts";
import { oversizeRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-oversize",
  title: "Standing rules: outside file is above the readable limit",
  page: "rules",
  covers: ["web.settings-standing-rules.variant-view-replacing-null"],
  rules: [oversizeRules],
  text: "These rules are too large to show",
});
