import { socialList } from "./social-fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "social-notice",
  "Phone: a linked social account has a problem",
  "Old Connections link → Social accounts",
  ["phone.social.notice"],
  { as: "owner", rules: [socialList(1, "The paper catalogue service needs signing in again.")] },
);
