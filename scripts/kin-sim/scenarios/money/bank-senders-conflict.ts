import { bankSenders, failure, scene } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.conflict",
  "Bank alert addresses: conflict",
  alertsPage,
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
  {
    rules: [failure(bankSenders, "conflict")],
    phone: phoneCompany,
    covers: ["phone.bank-senders.list-failed-conflict"],
  },
);
