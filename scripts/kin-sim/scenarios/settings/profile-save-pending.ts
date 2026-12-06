import { held, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "profile-save-pending",
  title: "Profile: save is pending and keeps the typed name",
  page: "profile",
  covers: [],
  rules: [held("kin.people.updateProfile")],
  steps: [tap("Edit name: Rhea Kapoor"), type("Name", "Rhea Paper Studio"), tap("Save profile")],
  text: "Saving…",
});
