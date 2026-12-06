import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-service-menu",
  title: "Connections: choose another service",
  page: "connections",
  covers: ["web.settings-connections.popover"],
  steps: [
    tap("Add service"),
    tap('css=[role=dialog] [aria-label="Service"]'),
    scroll("Another service"),
  ],
});
