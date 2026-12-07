import { held, settings, skeleton, tap } from "./fixtures.ts";

export default settings({
  name: "keys-list-loading",
  title: "Coding agent keys: expanded list hangs",
  page: "profile",
  covers: [],
  rules: [held("kin.tasksKeys.list")],
  steps: [
    tap('css=section[aria-label="Coding agent keys"] button:has-text("Show")'),
    skeleton("Coding agent keys"),
  ],
});
