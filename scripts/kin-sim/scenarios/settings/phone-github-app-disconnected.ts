import { githubAccount } from "./github-fixtures.ts";
import { answer } from "./fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "github-app-disconnected",
  "Phone: GitHub App disconnected",
  "Old Connections link → GitHub → Disconnect the App → Confirm",
  ["phone.github.app-disconnected"],
  {
    as: "owner",
    rules: [githubAccount, answer("kin.github.app.disconnect", { settingsUrl: null })],
  },
);
