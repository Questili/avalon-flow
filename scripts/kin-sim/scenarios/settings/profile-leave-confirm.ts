import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-leave-confirm",
  title: "Profile: teammate confirms leaving team on this browser",
  page: "profile",
  covers: [],
  as: "teammate",
  steps: [tap("Leave")],
  text: "Leave this team?",
  phone: "Settings → This phone → Sign out",
});
