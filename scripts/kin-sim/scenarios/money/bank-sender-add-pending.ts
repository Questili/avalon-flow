import { bankSenders, hang, replace, scene } from "./fixtures.ts";
import { alertsPage, newSenderFields, submitNewSender } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.add-pending",
  "Bank alert addresses: saving blocks edits",
  alertsPage,
  "Saving…",
  {
    rules: [replace(bankSenders, { rows: [] }), hang("kin.bankSenders.add")],
    steps: [...newSenderFields, submitNewSender],
    covers: [
      "web.settings-connections-bank-alert-addresses.pending",
      "web.settings-connections-bank-alert-addresses.pending-2",
      "web.settings-connections-bank-alert-addresses.pending-3",
      "web.settings-connections-bank-alert-addresses.pending-4",
    ],
  },
);
