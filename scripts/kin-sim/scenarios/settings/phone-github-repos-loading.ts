import { githubWatching } from "./github-fixtures.ts";
import { held } from "./fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "github-repos-loading",
  "Phone: GitHub repos have not arrived",
  "Old Connections link → GitHub → Show repos",
  ["phone.github.repos-loading"],
  { as: "owner", rules: [githubWatching(12), held("kin.github.repos")] },
);
