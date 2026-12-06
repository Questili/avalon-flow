import { otherServices } from "./connection-fixtures.ts";
import { legacyConnections, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connections-many",
  "Phone: multiple company connections",
  legacyConnections,
  ["phone.connections.many"],
  { as: "owner", setup: otherServices(160) },
);
