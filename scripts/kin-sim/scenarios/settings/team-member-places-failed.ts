import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-member-places-failed",
  title: "Teammate: Could not change which places Zoya sees",
  page: "team",
  covers: ["web.settings-team.failed-asyncresult-isfailure-result", "phone.teammate.problem"],
  rules: [failed("kin.people.setPlaces")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Can see Money"),
    scroll('css=section[aria-label="What they can see"] [role=alert]'),
  ],
  phone: "Settings → Team → Zoya Sheikh → Can see Money",
});
