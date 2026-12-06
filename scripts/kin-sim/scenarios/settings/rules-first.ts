import { settings } from "./fixtures.ts";
import { standingRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-first",
  title: "Standing rules: empty list with the first rule field",
  page: "rules",
  covers: ["web.settings-standing-rules.first-run-addfirst-adding-addrow-null"],
  rules: [standingRules("")],
  text: "Standing rules tell every agent how your company works. Add your first, or start from an example.",
});
