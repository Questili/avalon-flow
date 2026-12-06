import { otherServices } from "./connection-fixtures.ts";
import { settings } from "./fixtures.ts";

export default settings({
  name: "connections-other-one",
  title: "Connections: one other service with a descriptive name",
  page: "connections",
  covers: ["web.settings-connections.empty-others-length-0.one"],
  setup: otherServices(1),
  text: "Paper catalogue study edition 1 with appendix references and editorial notes",
});
