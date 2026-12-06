import { scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rules-removed-one",
  title: "Mail rules: one recently removed rule",
  page: mailRulesPage,
  covers: ["web.mail-rules.empty-showremoved-block-tag-ready-block-tag-empty.one"],
  setup: mailFixture({ state: "removed" }),
  steps: [
    tap("Show removed rules"),
    scroll('css=section[aria-label="Removed"] [data-kin-row-open]'),
  ],
  phone: `${mailRulesPhone} → Show removed rules`,
});
