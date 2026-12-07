import { failure, scene, tap } from "./fixtures.ts";
import { alertsPage, banks, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.remove-refused",
  "The host rejects removing the bank alert address",
  alertsPage,
  "Avalon Flow is unavailable.",
  {
    rules: [banks, failure("kin.bankSenders.remove", "unavailable")],
    phone: phoneCompany + " → remove the Cedar Mutual address → confirm",
    steps: [tap("Remove"), tap("Remove address")],
    covers: ["phone.bank-senders.problem"],
  },
);
