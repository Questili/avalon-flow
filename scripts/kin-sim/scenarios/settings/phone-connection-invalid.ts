import type { SimScenario } from "../../types.ts";

import { chatFailure } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-invalid",
  title: "Phone connection: invalid account state",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-invalid"],
  settle: "idle",
  rules: [
    chatFailure("kin.connections.get", "invalid_state", "This account has an invalid setup."),
  ],
} satisfies SimScenario;
