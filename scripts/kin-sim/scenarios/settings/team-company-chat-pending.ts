import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-company-chat-pending",
  title: "Team: making a company chat is pending",
  page: "team",
  covers: ["web.team-talk-to.pending-kin-company-chat-copy-failed"],
  rules: [held("kin.groups.setCompany")],
  steps: [
    tap("Company chat"),
    tap("Chief of staff"),
    scroll('css=[role=combobox][aria-label="Company chat"]:is([disabled],[aria-disabled=true])'),
  ],
});
