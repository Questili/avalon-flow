import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "sections-rename-dialog",
  title: "Sections: rename Clients form",
  page: "sections",
  covers: ["web.section-switch.variant-editing"],
  steps: [tap("Rename")],
  text: "Plural",
  phone: "Settings → Sections → Name",
});
