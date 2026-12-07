import { answer, held, scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-pause-list-pending",
  title: "Mail rule: Pause is waiting for the host on the list",
  page: mailRulesPage,
  covers: ["web.mail-rules.pending", "web.mail-rules.pending-3"],
  setup: mailFixture({
    state: "on",
    extra: [held("kin.mailRules.pause"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [tap("Pause"), scroll('css=button:text-is("Pause"):disabled')],
  phone: "Settings → Mail rules",
});
