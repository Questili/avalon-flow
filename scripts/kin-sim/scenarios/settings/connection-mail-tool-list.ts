import { scroll, settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-mail-tool-list",
  title: "Company mail: permissions, mail rules and per-tool controls",
  page: "connections",
  covers: [
    "web.connection-page.variant-mail",
    "web.connection-page.variant-mail-props-onopenrule-undefined",
    "web.connection-page.variant-mail-2",
  ],
  steps: [
    openCompanyMail,
    tap('css=[data-slot="kin-settings-row"]:has-text("Each tool") button:text-is("Show")'),
    scroll('css=[data-slot="kin-settings-row"]:has-text("Each tool") button:text-is("Hide")'),
  ],
});
