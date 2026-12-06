import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "team-failed",
  title: "Team: could not load people",
  page: "team",
  covers: [
    "web.settings-team.failed-failed-list-null-asyncresult-isfailure-people-asyncre",
    "web.settings-team.failed-team-failed",
  ],
  rules: [failed("kin.people.list")],
  text: "Couldn't load your team.",
  phone: "Settings → Team",
});
