import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "social-connect-form",
  title: "Social: choose whose accounts to connect",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.many-view-null-choices-length-0",
    "web.settings-connections-social-accounts.variant-view-null-open-kind-add-open-kind-rekey",
    "web.settings-connections-social-accounts.dialog",
    "web.settings-connections-social-accounts.dialog-2",
    "web.settings-connections-social-accounts.loading-rekey-null",
    "web.settings-connections-social-accounts.variant-choice-kind-client",
  ],
  steps: [tap("Connect accounts")],
  text: "Connect social accounts",
});
