import type { SimScenario } from "../../types.ts";
import { failed } from "./fixtures.ts";
import { legacyCompanyMailbox } from "./phone-fixtures.ts";

export default {
  id: "settings.phone-connection-device-refused",
  title: "Phone connection: this device may not read it",
  as: "owner",
  open: { phone: `${legacyCompanyMailbox}` },
  covers: ["phone.connection.connection-failed-device-refused"],
  settle: "idle",
  rules: [failed("kin.connections.get", "EnvironmentAuthorizationError")],
} satisfies SimScenario;
