import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "pictures-initial-key-pending",
  title: "Pictures: first key is being checked",
  page: "connections",
  covers: ["web.settings-connections-pictures.pending-3"],
  rules: [held("kin.pictures.set")],
  steps: [
    tap('css=section[aria-label="Pictures"] button:text-is("Connect")'),
    type("Key", "fixture-paper-print-key"),
    tap('css=[role=dialog] button[type=submit]:text-is("Connect")'),
    scroll('css=[role=dialog] button:text-is("Saving…"):disabled'),
  ],
});
