import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-member-role-pending",
  title: "Teammate: access change is still pending",
  page: "team",
  covers: ["web.settings-team.pending-kin-access-choices-map"],
  rules: [held("kin.people.setAccess")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Access"),
    tap("Co-owner"),
    tap("Make co-owner"),
    scroll('css=[role=combobox][aria-label="Access"]:is([disabled],[aria-disabled=true])'),
  ],
  phone: "Settings → Team → Zoya Sheikh → Access → Co-owner → Confirm",
});
