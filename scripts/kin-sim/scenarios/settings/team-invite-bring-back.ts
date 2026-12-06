import { settings, tap, type } from "./fixtures.ts";
import { removedTeammate } from "./team-fixtures.ts";

export default settings({
  name: "team-invite-bring-back",
  title: "Team: name conflict offers to bring back the former teammate",
  page: "team",
  covers: ["web.add-teammate-dialog.banner-default"],
  setup: removedTeammate,
  steps: [tap("Add teammate"), type("Their name", "Zoya Sheikh"), tap("Make link")],
  text: "Bring back Zoya Sheikh",
  phone: "Settings → Team → Add teammate → type Zoya Sheikh → Make link",
});
