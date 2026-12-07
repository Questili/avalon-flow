import { bankSenders, hang, scene } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.loading",
  "Bank alert addresses: waiting for the list",
  alertsPage,
  "Bank alert addresses",
  {
    rules: [hang(bankSenders)],
    phone: phoneCompany,
    covers: ["phone.bank-senders.loading"],
  },
);
