import { bankSenders, failure, scene } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.invalid",
  "Bank alert addresses: invalid",
  alertsPage,
  "This money request did not complete.",
  {
    rules: [failure(bankSenders, "invalid_state")],
    phone: phoneCompany,
    covers: ["phone.bank-senders.list-failed-invalid"],
  },
);
