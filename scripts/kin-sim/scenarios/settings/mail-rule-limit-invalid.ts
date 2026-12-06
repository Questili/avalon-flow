import { answer, settings, tap, type } from "./fixtures.ts";
import { mailFixture, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-limit-invalid",
  title: "Mail rule: monthly limit validation",
  page: mailRulesPage,
  covers: [],
  setup: mailFixture({ extra: [answer("kin.mailRules.history", { entries: [] })] }),
  steps: [openRule, tap("Change limit"), type("Runs a month, at most", "1001"), tap("Save")],
  text: "Enter a whole number from 1 to 1000.",
});
