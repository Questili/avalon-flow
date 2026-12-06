import { held, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "mail-rules-loading",
  title: "Mail rules: list still loading",
  page: "connections&at=kin-mail-rules",
  covers: ["web.mail-rules.loading-block-tag-loading", "phone.mail-rules.loading"],
  rules: [held("kin.mailRules.list")],
  steps: [scroll("css=#kin-mail-rules [role=status][aria-busy=true]")],
  phone: "Settings → Mail rules",
});
