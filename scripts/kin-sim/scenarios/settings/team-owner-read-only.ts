import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-owner-read-only",
  title: "Team: co-owner can see but not change the owner's access",
  page: "team",
  as: "co-owner",
  covers: ["web.settings-team.role-profile-canedit-true"],
  steps: [
    tap("Open Rhea Kapoor"),
    scroll('css=[data-kin-row-open][aria-label^="Open Rhea Kapoor"]'),
  ],
  phone: "Settings → Team → Rhea Kapoor",
});
