import { bankSenders, replace, scene } from "./fixtures.ts";

export default scene(
  "bank-senders.empty",
  "Connections: no bank alert addresses",
  "money?settings=connections&at=kin-bank-senders",
  "No bank alert addresses yet. Avalon Flow asks in chat when it notices a bank's alerts, or you can add one here.",
  {
    rules: [replace(bankSenders, { rows: [] })],
    as: "co-owner",
    covers: [
      "web.settings-connections-bank-alert-addresses.empty-rows-length-0",
      "web.settings-connections-bank-alert-addresses.role-permissions-canadd",
    ],
  },
);
