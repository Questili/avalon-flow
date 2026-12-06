import { held, scroll, settings, tap } from "./fixtures.ts";
import { sectionAccess } from "./sections-access-fixture.ts";

export default settings({
  name: "sections-original-name-pending",
  title: "Sections: restoring the default name is pending",
  page: "sections",
  covers: ["web.section-switch.pending-3", "web.section-switch.pending-4"],
  setup: sectionAccess("renamed", [held("kin.shell.set")]),
  steps: [tap("Use Avalon Flow's name"), scroll('css=button:text-is("Rename"):disabled')],
});
