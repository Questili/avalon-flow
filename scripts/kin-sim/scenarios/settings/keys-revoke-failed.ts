import { failed, scroll, settings, tap } from "./fixtures.ts";
import { keysListed } from "./key-fixtures.ts";

export default settings({
  name: "keys-revoke-failed",
  title: "Coding agent keys: removal failed and the key comes back",
  page: "profile",
  covers: [],
  rules: [keysListed, failed("kin.tasksKeys.revoke")],
  steps: [
    tap("Remove Paper catalogue workstation"),
    tap('css=[role=alertdialog] button:text-is("Remove key")'),
    scroll('css=section[aria-label="Coding agent keys"] [role=alert]'),
  ],
});
