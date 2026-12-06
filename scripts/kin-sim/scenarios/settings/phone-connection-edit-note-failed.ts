import { failed } from "./fixtures.ts";
import { legacyCompanyMailbox, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connection-edit-note-failed",
  "Phone: saving a company mailbox note failed",
  `${legacyCompanyMailbox} → What it’s for → enter a note → Save`,
  ["phone.connection-edit.problem"],
  { as: "owner", rules: [failed("kin.connections.update")] },
);
