import { bankSenders, replace, scene } from "./fixtures.ts";
import { alertsPage, singleBank, phoneCompany } from "./ledger-fixtures.ts";

export default scene(
  "bank-senders.one",
  "One approved bank alert address",
  alertsPage,
  singleBank.address,
  {
    rules: [replace(bankSenders, { rows: [singleBank] })],
    phone: phoneCompany,
    covers: ["web.settings-connections-bank-alert-addresses.empty-rows-length-0.one"],
  },
);
