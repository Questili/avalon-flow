import { held, settings, tap } from "./fixtures.ts";
import { expandKeys, keysListed } from "./key-fixtures.ts";

export default settings({
  name: "keys-revoke-pending",
  title: "Coding agent keys: key disappears before removal is acknowledged",
  page: "profile",
  covers: [],
  rules: [keysListed, held("kin.tasksKeys.revoke")],
  steps: [
    tap("Remove Paper catalogue workstation"),
    tap('css=[role=alertdialog] button:text-is("Remove key")'),
    expandKeys,
  ],
  text: "No keys yet.",
});
