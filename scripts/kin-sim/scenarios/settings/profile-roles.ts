import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-roles",
  title: "Profile: Role tags",
  page: "profile",
  covers: [],
  steps: [tap("Edit roles: Not set"), scroll('css=[data-kin-field="tags"] input')],
});
