import { settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "team-invite-namesake",
  title: "Team: existing first-name warning",
  page: "team",
  covers: ["web.add-teammate-dialog.banner-warning"],
  steps: [tap("Add teammate"), type("Their name", "Zoya Example")],
  text: "Someone called Zoya Sheikh is already on the team. Make the link only if this is someone else.",
});
