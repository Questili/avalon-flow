import { settings, scroll } from "./fixtures.ts";
import { sectionAccess } from "./sections-access-fixture.ts";

export default settings({
  name: "sections-renamed",
  title: "Sections: Clients now goes by Studios",
  page: "sections",
  covers: ["web.section-switch.variant-renamed"],
  setup: sectionAccess("renamed"),
  steps: [scroll('css=button:text-is("Use Avalon Flow\'s name")')],
});
