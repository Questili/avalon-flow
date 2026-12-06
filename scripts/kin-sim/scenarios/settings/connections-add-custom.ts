import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-custom",
  title: "Connections: custom server setup",
  page: "connections",
  covers: ["web.settings-connections.variant-chosen-custom"],
  steps: [
    tap("Add service"),
    tap('css=[role=dialog] [aria-label="Service"]'),
    tap("Another service"),
  ],
  text: "Server address",
});
