import { answer, failed, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-preview-failed",
  title: "Mail rule: preview failed without running mail",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-actions-preview"],
  setup: mailFixture({
    extra: [failed("kin.mailRules.preview"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [openRule, tap("Preview")],
  phone: `${mailRulePhone} → Preview`,
  text: "That didn't go through. Avalon Flow isn't answering right now. Try again in a moment.",
});
