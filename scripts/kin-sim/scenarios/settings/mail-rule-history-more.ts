import { settings } from "./fixtures.ts";
import { longMailHistory, mailFixture, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-history-more",
  title: "Mail rule: 30 runs with an expandable history",
  page: mailRulesPage,
  covers: [
    "web.mail-rules.variant-actions-history",
    "web.mail-rules.variant-shownruns-length-runs-length",
  ],
  setup: mailFixture({ extra: [longMailHistory] }),
  steps: [openRule],
  text: "Show all 30",
});
