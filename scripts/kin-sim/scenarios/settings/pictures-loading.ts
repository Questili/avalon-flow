import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "pictures-loading",
  title: "Pictures: service read held",
  page: "connections",
  covers: ["web.settings-connections-pictures.loading-rows-null"],
  rules: [held("kin.pictures.get")],
  steps: [skeleton("Pictures")],
});
