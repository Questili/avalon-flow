import { answer, settings, tap } from "./fixtures.ts";
import { checkSocialKey, socialCheck, socialView } from "./social-fixtures.ts";

export default settings({
  name: "social-connect-done",
  title: "Social accounts: connected after a simulated approval",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.status-done-null",
    "web.settings-connections-social-accounts.status-done-null-2",
  ],
  rules: [socialCheck(1), answer("kin.social.connect", socialView(1))],
  steps: [...checkSocialKey, tap("Connect these accounts")],
  text: "Our own accounts is connected. Social can read these accounts and draft for them; nothing posts until you confirm a week.",
});
