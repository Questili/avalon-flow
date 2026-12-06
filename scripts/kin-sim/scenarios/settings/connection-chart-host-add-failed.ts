import { failed, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connection-chart-host-add-failed",
  title: "Connections: the host refused a chart website",
  page: "connections",
  covers: ["web.kin-settings-controls.banner-error-2"],
  rules: [failed("kin.visuals.hosts.allow")],
  steps: [
    tap("Websites charts can load from"),
    type("Website to add", "maps.paper.example"),
    tap("Add"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
