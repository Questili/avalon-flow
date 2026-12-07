import { settings } from "./fixtures.ts";

export default settings({
  webStateProof: { kind: "ordinary-state" },
  name: "connections-other-empty",
  title: "Connections: no other services",
  page: "connections",
  covers: ["web.settings-connections.empty-others-length-0"],

  text: "Connect another service and your agents can look things up in it.",
});
