import { settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rules-removed-empty",
  title: "Mail rules: no recent removals",
  page: mailRulesPage,
  covers: ["web.mail-rules.empty-showremoved-block-tag-ready-block-tag-empty"],
  setup: mailFixture({ count: 0 }),
  steps: [tap("Show removed rules")],
  phone: `${mailRulesPhone} → Show removed rules`,
  text: "No rules removed in the last 30 days.",
});
