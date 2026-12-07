import { answer, held, scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-remove-pending",
  title: "Mail rule: Remove is waiting for the host",
  page: mailRulesPage,
  covers: ["web.mail-rules.pending-11"],
  setup: mailFixture({
    state: "on",
    extra: [held("kin.mailRules.remove"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [
    openRule,
    tap("Remove"),
    tap("Remove rule"),
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Remove"):disabled'),
  ],
  phone: mailRulePhone,
});
