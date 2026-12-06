import { failed } from "./fixtures.ts";
import { legacyConnections, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connection-add-submit-failed",
  "Phone: adding a custom service failed",
  `${legacyConnections} → Add → Other service → enter https://archive.paper.example/mcp → Connect`,
  ["phone.connection-add.problem"],
  { as: "owner", rules: [failed("kin.connections.add")] },
);
