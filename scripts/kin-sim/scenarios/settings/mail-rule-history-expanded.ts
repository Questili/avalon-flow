import { settings, tap } from "./fixtures.ts";
import { longMailHistory, mailFixture, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-history-expanded",
  title: "Mail rule: show all 30 past runs",
  page: mailRulesPage,
  covers: [],
  setup: mailFixture({ extra: [longMailHistory] }),
  steps: [openRule, tap("Show all 30")],
  text: "edition-30@paper.example",
});
