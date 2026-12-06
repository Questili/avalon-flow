import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-member-role-confirm",
  title: "Teammate: promotion to co-owner asks first",
  page: "team",
  covers: ["web.settings-team.role-props-viewer-owner-props-viewer-co-owner"],
  steps: [tap("Open Zoya Sheikh"), tap("Access"), tap("Co-owner")],
  text: "Make Zoya Sheikh a co-owner?",
  phone: "Settings → Team → Zoya Sheikh → Access",
});
