import { otherServices } from "./connection-fixtures.ts";
import { settings } from "./fixtures.ts";

export default settings({
  name: "connections-other-huge",
  title: "Connections: 160 other services with long descriptive names",
  page: "connections",
  covers: ["web.settings-connections.empty-others-length-0.huge"],
  setup: otherServices(160),
  text: "Paper catalogue study edition 160 with appendix references and editorial notes",
});
