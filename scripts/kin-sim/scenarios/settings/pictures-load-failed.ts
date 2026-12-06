import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "pictures-load-failed",
  title: "Pictures: service read failed",
  page: "connections",
  covers: ["web.settings-connections-pictures.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.pictures.get")],
  text: "Couldn't load the picture service",
});
