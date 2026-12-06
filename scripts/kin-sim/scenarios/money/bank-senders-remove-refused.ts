import { failure, scene, tap } from "./fixtures.ts";
import { alertsPage, banks, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.remove-refused",
  "The host rejects removing the bank alert address",
  alertsPage,
  "This money request did not complete.",
  {
    rules: [banks, failure("kin.bankSenders.remove", "invalid_state")],
    phone: phoneCompany + " → remove the Cedar Mutual address → confirm",
    steps: [tap("Remove"), tap("Remove address")],
    covers: ["phone.bank-senders.problem"],
  },
);
