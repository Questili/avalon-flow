import { scene, tap } from "./fixtures.ts";
import { alertsPage, banks, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.remove-confirm",
  "Bank alert addresses: asking before removing the counting address",
  alertsPage,
  "Remove balance-notifications@cedar-mutual.example?",
  {
    rules: [banks],
    phone: phoneCompany + " → Remove the Cedar Mutual address",
    steps: [tap("Remove")],
    covers: ["phone.bank-senders.remove-confirm"],
  },
);
