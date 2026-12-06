import { scroll, settings, slow } from "./fixtures.ts";

export default settings({
  name: "agents-loading",
  title: "Agents settings: list is slow to load",
  page: "agents",
  covers: ["web.settings-agents.loading-agents-null"],
  rules: [slow("kin.leads.list")],
  steps: [scroll("css=[role=dialog] [role=status][aria-busy=true]")],
  phone: "Settings → Agents",
});
