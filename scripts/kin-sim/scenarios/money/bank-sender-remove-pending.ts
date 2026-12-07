import { hang, scene, tap } from "./fixtures.ts";
import { alertsPage, banks } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.remove-pending",
  "Bank alert addresses: removal is still saving",
  alertsPage,
  "Counting",
  {
    rules: [banks, hang("kin.bankSenders.remove")],
    steps: [tap("Remove"), tap("Remove address")],
    covers: [
      "web.settings-connections-bank-alert-addresses.pending-kin-bank-senders-remove",
      "web.settings-connections-bank-alert-addresses.pending-kin-bank-senders-countagain",
    ],
  },
);
