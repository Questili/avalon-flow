import type { SimScenario } from "../../types.ts";

import { chatFailure } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-refused",
  title: "Phone connection: account read refused",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-not-allowed"],
  settle: "idle",
  rules: [chatFailure("kin.connections.get", "not_allowed", "This connection isn't open to you.")],
} satisfies SimScenario;
