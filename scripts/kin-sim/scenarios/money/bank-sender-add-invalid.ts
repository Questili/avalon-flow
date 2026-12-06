import { bankSenders, replace, scene, tap } from "./fixtures.ts";
import { alertsPage, submitNewSender } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.add-invalid",
  "Bank alert addresses: three missing fields",
  alertsPage,
  "Enter the bank's alert email address.",
  {
    rules: [replace(bankSenders, { rows: [] })],
    steps: [tap("Add address"), submitNewSender],
    covers: [
      "web.settings-connections-bank-alert-addresses.failed-problems-address-undefined",
      "web.settings-connections-bank-alert-addresses.failed-problems-bankname-undefined",
      "web.settings-connections-bank-alert-addresses.failed-problems-accounts-undefined",
    ],
  },
);
