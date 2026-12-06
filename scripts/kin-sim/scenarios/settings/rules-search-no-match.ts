import { settings, type } from "./fixtures.ts";
import { paperRules } from "./rules-fixtures.ts";

export default settings({
  name: "rules-search-no-match",
  title: "Standing rules: search returns no matches",
  page: "rules",
  covers: ["web.settings-standing-rules.empty-shown-length-0-rows-length-0"],
  rules: [paperRules],
  steps: [type("Search rules", "plaster varnish")],
  text: "No rule has those words.",
});
