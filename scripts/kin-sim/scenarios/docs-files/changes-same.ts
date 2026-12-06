import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-same",
  title: "Two versions with identical text",
  covers: [
    "web.doc-page.loading-patch-null",
    "web.doc-page.notice-notice",
    "phone.doc-changes.same",
  ],
  open: {
    web: docWeb + "&changes=2&from=2",
    phone: docPhone + " → compare version 2 with version 2",
  },
  setup: reviseBrief,
  settle: { text: "Nothing changed" },
});
