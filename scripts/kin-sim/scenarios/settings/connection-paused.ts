import { scroll, settings } from "./fixtures.ts";
import { companyMailState, openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-paused",
  title: "Company mail: owner paused the mailbox",
  page: "connections",
  covers: [],
  setup: companyMailState("paused", true),
  steps: [
    openCompanyMail,
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Resume")'),
  ],
  text: "Paused. Agents can't use it until you resume it.",
});
