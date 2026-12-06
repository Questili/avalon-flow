import { bankSenders, busy, scene } from "./fixtures.ts";
import { alertsPage, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.busy",
  "Bank alert addresses: the host is unavailable",
  alertsPage,
  "Couldn't load bank alert addresses. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [busy(bankSenders)],
    phone: phoneCompany,
    covers: ["phone.bank-senders.list-failed-busy"],
  },
);
