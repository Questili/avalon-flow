import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "phone-apps-failed",
  title: "Phone apps: build list failed",
  page: "host",
  covers: ["web.avalon-flow-s-computer-phone-apps.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.app.builds")],
  text: "Couldn't load the phone apps.",
});
