import { held, settings, skeleton } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-read-loading",
  title: "Company mail: details hang before permissions load",
  page: "connections",
  covers: ["web.connection-page.loading-detail-null"],
  rules: [held("kin.connections.get")],
  steps: [openCompanyMail, skeleton("What agents may do")],
  phone: "Old link: kin/:env/:org/connections → accounts@ambermill.example",
});
