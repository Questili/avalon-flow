import { answer, settings } from "./fixtures.ts";

export default settings({
  name: "mail-rules-empty",
  title: "Mail rules: no rules have been made",
  page: "connections&at=kin-mail-rules",
  covers: ["web.mail-rules.empty-block-tag-ready-block-tag-empty", "phone.mail-rules.empty"],
  rules: [answer("kin.mailRules.list", { rules: [] })],
  text: "No rules yet. Ask an agent in chat for one. It turns on when you tap its card.",
  phone: "Settings → Mail rules",
});
