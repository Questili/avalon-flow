import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "profile-failed",
  title: "Profile: owner profile failed to load",
  page: "profile",
  covers: [],
  rules: [failed("kin.people.profiles")],
  text: "Couldn't load this profile.",
  phone: "Settings → Profile",
});
