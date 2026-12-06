import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-org-service",
  title: "Connections: organisation name for a service",
  page: "connections",
  covers: ["web.settings-connections.variant-service-fields-includes-org-true"],
  steps: [
    tap("Add service"),
    tap('css=[role=dialog] [aria-label="Service"]'),
    tap("Sentry · Sign in"),
  ],
  text: "Organization",
});
