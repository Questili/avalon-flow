import { oneOfferedService } from "./connection-fixtures.ts";
import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-private-address",
  title: "Connections: hidden connection address field",
  page: "connections",
  covers: ["web.settings-connections.variant-service-fields-includes-secreturl-true"],
  setup: oneOfferedService("secretUrl"),
  steps: [tap("Add service")],
  text: "Server address",
});
