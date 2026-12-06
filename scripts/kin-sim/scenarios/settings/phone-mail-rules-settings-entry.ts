import { mailFixture } from "./mail-fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rules-settings-entry",
  "Phone: owner can open Mail rules from Settings",
  "Settings → Company",
  ["phone.mail-rules.section.row"],
  { as: "owner", setup: mailFixture() },
);
