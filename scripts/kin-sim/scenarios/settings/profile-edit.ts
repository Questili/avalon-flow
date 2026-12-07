import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-edit",
  title: "Profile: edit your name and picture",
  page: "profile",
  covers: [],
  steps: [tap("Edit name: Rhea Kapoor")],
  text: "Edit profile",
  phone: "Settings → Profile → Edit",
});
