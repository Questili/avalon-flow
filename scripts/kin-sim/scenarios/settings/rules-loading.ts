import { held, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "rules-loading",
  title: "Standing rules: read still loading",
  page: "rules",
  covers: ["web.settings-standing-rules.failed-problem-null"],
  rules: [held("kin.memory.readRules")],
  steps: [scroll('css=[role=dialog][aria-label="Settings"] [role=status][aria-busy=true]')],
});
