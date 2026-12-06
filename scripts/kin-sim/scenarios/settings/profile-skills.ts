import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-skills",
  title: "Profile: Skills",
  page: "profile",
  covers: [],
  steps: [tap("Edit skills: Not set"), scroll('css=[data-kin-field="skills"] textarea')],
});
