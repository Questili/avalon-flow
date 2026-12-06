import { scroll, settings, tap } from "./fixtures.ts";
import { standingRules } from "./rules-fixtures.ts";

const example = "Ask me before agreeing a price with a client.";
export default settings({
  name: "rules-fresh-example",
  title: "Standing rules: an unsaved example can still be taken out",
  page: "rules",
  covers: [
    "web.settings-standing-rules.variant-row-fresh-added-has-row-text",
    "web.settings-standing-rules.loading-view-cansave-view-saving",
  ],
  rules: [standingRules("")],
  steps: [
    tap(`Add example: ${example}`),
    scroll(`css=button[aria-label=${JSON.stringify(`Take out new rule: ${example}`)}]`),
  ],
});
