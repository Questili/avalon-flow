import { held, settings, tap } from "./fixtures.ts";
import { checkSocialKey, socialCheck } from "./social-fixtures.ts";

export default settings({
  name: "social-connect-pending",
  title: "Social accounts: connecting approved accounts has not answered",
  page: "connections",
  covers: [],
  rules: [socialCheck(1), held("kin.social.connect")],
  steps: [...checkSocialKey, tap("Connect these accounts")],
  text: "Connecting…",
});
