import { settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-paused",
  title: "Mail rules: paused rule can be resumed",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-actions-resume"],
  setup: mailFixture({ state: "paused" }),
  phone: mailRulesPhone,
  steps: [tap("Paused · 1")],
  text: "Resume",
});
