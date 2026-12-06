import { failed } from "./fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "settings-settle-failed",
  "Phone: saving when read chats settle failed",
  "Settings → Settle chats after → After 6 hours",
  ["phone.settings.settle.problem"],
  { as: "owner", rules: [failed("kin.people.updateProfile")] },
);
