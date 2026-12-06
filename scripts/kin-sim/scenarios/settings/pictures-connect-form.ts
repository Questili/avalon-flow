import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "pictures-connect-form",
  title: "Pictures: connect a service without saving a key",
  page: "connections",
  covers: ["web.settings-connections-pictures.variant-rows-null-open-null"],
  steps: [
    tap('css=section[aria-label="Pictures"] button:text-is("Connect")'),
    scroll("css=[role=dialog] input[type=password]"),
  ],
});
