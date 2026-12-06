import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "mail-rules-failed",
  title: "Mail rules: could not load company rules",
  page: "connections&at=kin-mail-rules",
  covers: [],
  rules: [failed("kin.mailRules.list")],
  text: "Couldn't load mail rules. Avalon Flow isn't answering right now. Try again in a moment.",
  phone: "Settings → Mail rules",
});
