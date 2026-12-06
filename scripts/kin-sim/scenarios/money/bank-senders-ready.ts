import { scene } from "./fixtures.ts";
import { alertsPage, banks, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.ready",
  "Bank alert addresses: counting, waiting, and not counted",
  alertsPage,
  "Waiting for the owner",
  {
    rules: [banks],
    phone: phoneCompany,
    covers: [
      "web.settings-connections-bank-alert-addresses.role-rows-length-0-permissions-canadd",
      "web.settings-connections-bank-alert-addresses.badge-statevariant-kin-bank-senders-remove",
      "web.settings-connections-bank-alert-addresses.variant-row-canremove-props-canremove",
      "phone.bank-senders.many",
    ],
  },
);
