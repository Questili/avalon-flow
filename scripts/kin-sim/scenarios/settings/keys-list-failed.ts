import { failed, settings, tap } from "./fixtures.ts";

export default settings({
  name: "keys-list-failed",
  title: "Coding agent keys: expanded list failed",
  page: "profile",
  covers: [],
  rules: [failed("kin.tasksKeys.list")],
  steps: [tap('css=section[aria-label="Coding agent keys"] button:has-text("Show")')],
  text: "Couldn't load coding agent keys.",
});
