import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-company-menu",
  title: "Connections: add company mail menu",
  page: "connections",
  covers: ["web.settings-connections.menu"],
  steps: [tap("Add company mail"), scroll("css=[role=menu] [role=menuitem] >> nth=0")],
});
