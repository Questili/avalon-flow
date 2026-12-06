import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "team-invite-failed",
  title: "Team: making the invite failed",
  page: "team",
  covers: ["web.add-teammate-dialog.banner-error"],
  rules: [failed("kin.people.createInvite")],
  steps: [tap("Add teammate"), type("Their name", "Wren Bell"), tap("Make link")],
  text: "Couldn't make this link. Avalon Flow isn't answering right now. Try again in a moment.",
});
