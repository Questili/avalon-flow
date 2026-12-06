import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-agent-choice-pending",
  title: "Team: a new team agent is still being saved",
  page: "team",
  covers: ["web.team-talk-to.pending-kin-team-agent-copy-failed"],
  rules: [held("kin.org.setTeamAgent")],
  steps: [
    tap("Team agent"),
    tap("Finance"),
    scroll('css=[role=combobox][aria-label="Team agent"]:is([disabled],[aria-disabled=true])'),
  ],
});
