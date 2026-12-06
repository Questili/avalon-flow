import { settings } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-one",
  title: "Mail rules: one live rule",
  page: mailRulesPage,
  covers: [
    "web.mail-rules.empty-block-tag-ready-block-tag-empty.one",
    "web.mail-rules.variant-actions-pause-actions-resume-actions-remove",
    "web.mail-rules.variant-actions-pause",
    "web.mail-rules.variant-actions-remove",
  ],
  setup: mailFixture(),
  text: "1 rule. That's everything.",
  phone: mailRulesPhone,
});
