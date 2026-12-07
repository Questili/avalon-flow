import { settings } from "./fixtures.ts";
import { mailFixture, mailRulesPage, mailRulesPhone } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-huge",
  title: "Mail rules: 160 active rules",
  page: mailRulesPage,
  covers: ["web.mail-rules.empty-block-tag-ready-block-tag-empty.huge", "phone.mail-rules.many"],
  setup: mailFixture({ count: 160 }),
  phone: mailRulesPhone,
  text: "Turned on · 160",
});
