import { answer } from "./fixtures.ts";
import { ORG } from "../../../kin-verify/instance.ts";
import { legacyConnections, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connections-empty",
  "Phone: no company connections",
  legacyConnections,
  ["phone.connections.empty"],
  {
    as: "owner",
    rules: [
      answer("kin.connections.list", {
        orgId: ORG,
        connections: [],
        services: [],
        signInAddress: "https://accounts.paper.example/return",
      }),
    ],
  },
);
