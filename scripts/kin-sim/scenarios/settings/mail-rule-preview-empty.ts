import { scroll, settings, tap } from "./fixtures.ts";
import {
  mailPreviewEmpty,
  mailFixture,
  mailRulesPage,
  openRule,
  mailHistoryEmpty,
} from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-preview-empty",
  title: "Mail rule: no sample mail matched",
  page: mailRulesPage,
  covers: [],
  setup: mailFixture({ extra: [mailPreviewEmpty, mailHistoryEmpty] }),
  steps: [
    openRule,
    tap("Preview"),
    scroll('css=section[aria-label^="What would have matched"] p:has-text("No mail")'),
  ],
});
