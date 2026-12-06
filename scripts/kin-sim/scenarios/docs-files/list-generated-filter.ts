import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.list-generated-filter",
  title: "Docs can filter to generated files",
  covers: ["web.docs-list-search-hits.variant-filter-show-tag-files", "phone.docs.files-chip"],
  open: { web: "docs", phone: "Home → Docs → Show → Made files" },
  steps: [tap(button("Filter")), tap("Made files")],
  settle: { text: "Invoices, receipts and exports also show on the record they were made for." },
});
