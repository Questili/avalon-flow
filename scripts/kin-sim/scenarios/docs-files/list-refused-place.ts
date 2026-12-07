import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.list-refused-place",
  title: "The Docs subscription refuses this viewer",
  as: "teammate",
  covers: ["web.docs-list-search-hits.notice-kin-docs-unavailable", "phone.docs.unavailable"],
  open: { web: "docs", phone: "Home → Docs" },
  rules: [failure("kin.docs.subscribe", "refused")],
  settle: { text: "Docs aren't available to you yet" },
});
