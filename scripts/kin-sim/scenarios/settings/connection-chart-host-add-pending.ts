import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connection-chart-host-add-pending",
  title: "Connections: adding a chart website is pending",
  page: "connections",
  covers: ["web.kin-settings-controls.pending-kin-settings-copy-done"],
  rules: [held("kin.visuals.hosts.allow")],
  steps: [
    tap("Websites charts can load from"),
    type("Website to add", "maps.paper.example"),
    tap("Add"),
    scroll('css=[role=dialog] button:text-is("Done"):disabled'),
  ],
});
