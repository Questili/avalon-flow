import type { SimScenario } from "../../types.ts";

import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-ready",
  title: "Phone connection: an active company account",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.ready"],
  settle: "idle",
} satisfies SimScenario;
