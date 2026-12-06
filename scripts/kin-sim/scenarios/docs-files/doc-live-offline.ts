import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-live-offline",
  title: "Docs opens while its host is offline",
  covers: ["phone.docs.offline", "web.docs-list-search-hits.offline-shown-offline"],
  open: { web: "docs", phone: "Home → Docs" },
  setup: (sim) => sim.offline(40_000),
  settle: { text: "You're offline" },
});
