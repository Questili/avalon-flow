import { settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "profile-no-name",
  title: "Profile: validation for an empty name",
  page: "profile",
  covers: [],
  steps: [tap("Edit name: Rhea Kapoor"), type("Name", ""), tap("Save profile")],
  text: "Add a name.",
});
