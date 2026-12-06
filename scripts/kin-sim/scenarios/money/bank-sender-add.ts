import { bankSenders, replace, scene, tap } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.add-form",
  "Bank alert addresses: adding a new address",
  alertsPage,
  "Add bank alert address",
  {
    rules: [replace(bankSenders, { rows: [] })],
    phone: phoneCompany + " → Add address",
    steps: [tap("Add address")],
    covers: ["phone.bank-sender-add.ready"],
  },
);
