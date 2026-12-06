import { scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rules-removed-huge",
  title: "Mail rules: scroll to the end of 160 removed rules",
  page: mailRulesPage,
  covers: ["web.mail-rules.empty-showremoved-block-tag-ready-block-tag-empty.huge"],
  phone: `${mailRulesPhone} → Show removed rules`,
  setup: mailFixture({ state: "removed", count: 160 }),
  steps: [
    tap("Show removed rules"),
    scroll(
      'css=section[aria-label="Removed"] button[data-kin-row-open]:has-text("catalogue line 160")',
    ),
  ],
});
