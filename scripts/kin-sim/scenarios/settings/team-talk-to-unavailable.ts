import { failed, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "team-talk-to-unavailable",
  title: "Team: Agents everyone can use disappears when agents cannot be read",
  page: "team",
  covers: ["web.team-talk-to.loading-held-null"],
  rules: [failed("kin.leads.list")],
  steps: [scroll('css=[role=dialog]:not(:has(section[aria-label="Agents everyone can use"]))')],
  text: "Add teammate",
});
