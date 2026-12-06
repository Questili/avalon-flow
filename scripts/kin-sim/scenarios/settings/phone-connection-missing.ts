import type { SimScenario } from "../../types.ts";

import { chatFailure } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-missing",
  title: "Phone connection: the account no longer exists",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-gone"],
  settle: "idle",
  rules: [
    chatFailure("kin.connections.get", "not_found", "Avalon Flow couldn't find that connection."),
  ],
} satisfies SimScenario;
