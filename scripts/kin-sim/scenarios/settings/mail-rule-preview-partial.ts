import { scroll, settings, tap } from "./fixtures.ts";
import {
  mailPreviewPartial,
  mailFixture,
  mailRulesPage,
  openRule,
  mailHistoryEmpty,
} from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-preview-partial",
  title: "Mail rule: partial preview with an unverified sender",
  page: mailRulesPage,
  covers: [],
  setup: mailFixture({ extra: [mailPreviewPartial, mailHistoryEmpty] }),
  steps: [
    openRule,
    tap("Preview"),
    scroll('css=section[aria-label^="What would have matched"] :text("older mail may be missing")'),
  ],
});
