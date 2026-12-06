import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "profile-github-username-failed",
  title: "Profile: GitHub username save refused",
  page: "profile",
  covers: [],
  rules: [failed("kin.people.setGithubLogin")],
  steps: [
    tap("GitHub username: Not set"),
    type('css=[role=dialog] input[data-slot="input"]:not([type=checkbox])', "ambermill-paper"),
    tap("Save username"),
  ],
  text: "Couldn't save the GitHub username. Avalon Flow isn't answering right now. Try again in a moment.",
});
