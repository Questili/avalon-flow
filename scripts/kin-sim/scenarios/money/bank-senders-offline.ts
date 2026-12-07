import { bankSenders, disconnectedRead, scene } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.offline",
  "Bank alert addresses: offline",
  alertsPage,
  "Couldn't load bank alert addresses. Check your connection to the server and try again.",
  {
    rules: [disconnectedRead(bankSenders)],
    phone: phoneCompany,
    covers: ["phone.bank-senders.list-failed-offline"],
  },
);
