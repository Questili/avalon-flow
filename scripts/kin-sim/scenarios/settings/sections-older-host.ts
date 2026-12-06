import { settings } from "./fixtures.ts";
import { sectionAccess } from "./sections-access-fixture.ts";

export default settings({
  name: "sections-older-host",
  title: "Sections: the host predates section settings",
  page: "sections",
  covers: ["web.section-switch.older-server-kin-sections-page-olderhost"],
  setup: sectionAccess("older"),
  text: "This computer's Avalon Flow is too old for sections. Update it to choose them.",
});
