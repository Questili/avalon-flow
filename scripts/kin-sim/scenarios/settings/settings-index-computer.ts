import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "settings-index-computer",
  title: "Settings index: the local app settings group opens",
  page: "",
  covers: [
    "web.kin-settings-view-narrow.loading-section-null",
    "web.kin-settings-view-narrow.variant-group-id-computer",
  ],
  steps: [tap("This computer")],
  text: "Providers and models",
});
