import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "agents-failed",
  title: "Agents settings: list could not load",
  page: "agents",
  covers: ["web.settings-agents.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.leads.list")],
  text: "Couldn't load your agents.",
  phone: "Settings → Agents",
});
