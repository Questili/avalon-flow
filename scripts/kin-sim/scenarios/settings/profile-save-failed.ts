import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "profile-save-failed",
  title: "Profile: edit failed, your typed name stays",
  page: "profile",
  covers: [],
  rules: [failed("kin.people.updateProfile")],
  steps: [tap("Edit name: Rhea Kapoor"), type("Name", "Rhea Paper Studio"), tap("Save profile")],
  text: "Couldn't save. Avalon Flow isn't answering right now. Try again in a moment.",
  phone: "Settings → Profile → Edit",
});
