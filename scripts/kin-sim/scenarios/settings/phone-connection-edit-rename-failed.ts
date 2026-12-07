import { failed } from "./fixtures.ts";
import { legacyCompanyMailbox, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connection-edit-rename-failed",
  "Phone: renaming a company mailbox failed",
  `${legacyCompanyMailbox} → Name in Avalon Flow → enter a name → Save`,
  ["phone.connection-edit.problem-2"],
  { as: "owner", rules: [failed("kin.connections.update")] },
);
