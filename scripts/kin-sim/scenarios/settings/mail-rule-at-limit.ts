import { settings } from "./fixtures.ts";
import { mailFixture, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-at-limit",
  title: "Mail rule: monthly cap reached",
  page: mailRulesPage,
  covers: ["web.mail-rules.loading-fact-label-copy-facts-limit-actions-setlimit-limit-n"],
  setup: mailFixture({ atLimit: true }),
  steps: [openRule],
  text: "Change limit",
});
