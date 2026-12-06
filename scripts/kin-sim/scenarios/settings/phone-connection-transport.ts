import type { SimScenario } from "../../types.ts";

import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-transport",
  title: "Phone connection: RPC transport failed",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-offline"],
  settle: "idle",
  rules: [
    {
      id: "phone.connection.transport",
      match: { method: "kin.connections.get" },
      action: { kind: "defect", message: "Simulated transport failure" },
    },
  ],
} satisfies SimScenario;
