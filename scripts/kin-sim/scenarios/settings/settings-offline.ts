import { settings } from "./fixtures.ts";

export default settings({
  name: "settings-offline",
  title: "Settings: the host is offline",
  page: "team",
  covers: ["web.connection.kin-settings:offline"],
  setup: (sim) => sim.offline(120_000),
  text: "This comes back when the connection does.",
});
