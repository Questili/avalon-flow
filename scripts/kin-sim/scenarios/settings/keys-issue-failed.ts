import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "keys-issue-failed",
  title: "Coding agent keys: making a key failed",
  page: "profile",
  covers: [],
  rules: [failed("kin.tasksKeys.issue")],
  steps: [
    tap('css=section[aria-label="Coding agent keys"] button:has-text("Show")'),
    tap("Make a key"),
    type("What is it for?", "Paper catalogue workstation"),
    tap("Make key"),
  ],
  text: "Couldn't make the key. Avalon Flow isn't answering right now. Try again in a moment.",
});
