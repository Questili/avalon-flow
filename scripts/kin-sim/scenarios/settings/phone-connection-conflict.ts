import type { SimScenario } from "../../types.ts";

import { chatFailure } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-conflict",
  title: "Phone connection: conflict reading the account",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-conflict"],
  settle: "idle",
  rules: [chatFailure("kin.connections.get", "conflict", "The account changed.")],
} satisfies SimScenario;
