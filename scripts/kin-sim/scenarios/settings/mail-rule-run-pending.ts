import { answer, held, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-run-pending",
  title: "Mail rule: Run now is waiting for the host",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-actions-runnow", "web.mail-rules.pending-7"],
  setup: mailFixture({
    extra: [held("kin.mailRules.runNow"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [openRule, tap("Run now")],
  phone: `${mailRulePhone} → Run now → Confirm`,
  text: "Looking for mail",
});
