import { bankSenders, failure, replace, scene, tap } from "./fixtures.ts";
import { alertsPage, newSenderFields, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.add-failed",
  "Bank alert addresses: the host refuses the submission",
  alertsPage,
  "This money request did not complete.",
  {
    rules: [replace(bankSenders, { rows: [] }), failure("kin.bankSenders.add", "invalid_state")],
    phone: phoneCompany + " → Add address → fill the three invented fields → Add address",
    steps: [...newSenderFields, tap("Add address")],
    covers: ["phone.bank-sender-add.problem"],
  },
);
