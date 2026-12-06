import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "connections-loading",
  title: "Connections: company mail list hangs",
  page: "connections",
  covers: ["web.settings-connections.loading-view-null", "phone.connections.loading"],
  rules: [held("kin.connections.list")],
  steps: [skeleton("Company mail")],
  phone: "Old link: kin/:env/:org/connections",
});
