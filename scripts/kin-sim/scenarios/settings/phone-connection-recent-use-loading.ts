import type { SimScenario } from "../../types.ts";
import { held } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-recent-use-loading",
  title: "Phone connection: recent use is still loading",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox} → Recent use` },
  covers: ["phone.connection.calls-loading"],
  settle: "idle",
  rules: [held("kin.connections.calls")],
} satisfies SimScenario;
