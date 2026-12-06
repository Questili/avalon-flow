import { openCompanyMail } from "./connection-fixtures.ts";
import { failed, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "connection-detail-failed",
  title: "Company mail: a failed detail read leaves permissions loading",
  page: "connections",
  covers: ["phone.connection.connection-failed-busy"],
  phone: "Old connection link → accounts@ambermill.example",
  rules: [failed("kin.connections.get")],
  steps: [openCompanyMail, skeleton("What agents may do")],
});
