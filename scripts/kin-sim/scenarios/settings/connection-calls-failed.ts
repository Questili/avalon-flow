import { failed, settings } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-calls-failed",
  title: "Company mail: recent use failed",
  page: "connections",
  covers: ["web.connection-page.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.connections.calls")],
  steps: [openCompanyMail],
  text: "Couldn't load recent use.",
  phone: "Old link: kin/:env/:org/connections → accounts@ambermill.example",
});
