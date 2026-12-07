import { answer, failed } from "./fixtures.ts";
import { socialCheck, socialView } from "./social-fixtures.ts";
import { legacyConnections, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "social-connect-failed",
  "Phone: connecting a checked social key failed",
  `${legacyConnections} → Social accounts → Connect accounts → enter fixture-only key → Check the key → Connect`,
  ["phone.social-connect.problem"],
  {
    as: "owner",
    rules: [
      answer("kin.social.list", { ...socialView(0), groups: [], ownFree: true }),
      socialCheck(1),
      failed("kin.social.connect"),
    ],
  },
);
