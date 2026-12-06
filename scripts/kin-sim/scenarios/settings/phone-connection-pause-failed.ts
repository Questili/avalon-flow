import type { SimScenario } from "../../types.ts";
import { failed } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-pause-failed",
  title: "Phone connection: pausing the account failed",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox} → Pause` },
  covers: ["phone.connection.problem"],
  settle: "idle",
  rules: [failed("kin.connections.update")],
} satisfies SimScenario;
