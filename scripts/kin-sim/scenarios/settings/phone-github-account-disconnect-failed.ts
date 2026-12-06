import { githubWatching } from "./github-fixtures.ts";
import { failed } from "./fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "github-account-disconnect-failed",
  "Phone: disconnecting the GitHub account failed",
  "Old Connections link → GitHub → Disconnect GitHub → Confirm",
  ["phone.github.problem"],
  { as: "owner", rules: [githubWatching(2), failed("kin.github.disconnect")] },
);
