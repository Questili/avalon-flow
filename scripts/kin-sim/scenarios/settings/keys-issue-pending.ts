import { held, scroll, settings } from "./fixtures.ts";
import { makeKey } from "./key-fixtures.ts";

export default settings({
  name: "keys-issue-pending",
  title: "Coding agent keys: making a key is pending",
  page: "profile",
  covers: [],
  rules: [held("kin.tasksKeys.issue")],
  steps: [...makeKey, scroll('css=button[aria-busy=true]:text-is("Make key")')],
});
