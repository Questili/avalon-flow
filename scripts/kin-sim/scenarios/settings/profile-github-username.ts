import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-github-username",
  title: "Profile: enter the GitHub username",
  page: "profile",
  covers: [],
  steps: [tap("GitHub username: Not set")],
  text: "Save username",
});
