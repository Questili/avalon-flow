import { chatFailure, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "connections-no-mail-work",
  title: "Connections: the server refuses all three company-mail workflows",
  page: "connections",
  covers: ["web.settings-connections.empty-rows-length-0"],
  rules: [
    chatFailure("kin.mailRules.list", "not_allowed", "Mail rules aren't open on this host."),
    chatFailure("kin.bankSenders.list", "not_allowed", "Bank alerts aren't open on this host."),
    chatFailure("kin.billSenders.list", "not_allowed", "Billing senders aren't open on this host."),
  ],
  steps: [
    scroll(
      'css=[role=dialog]:not(:has(section[aria-label="What agents do with company mail"])) section[aria-label="Company mail"]',
    ),
  ],
});
