import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.list-place-loading",
  title: "The Docs place waits for its first work frame",
  covers: ["phone.place.docs.loading-slow"],
  open: { web: "docs", phone: "Home → Docs" },
  rules: [rule("kin.work.subscribe", { kind: "hang" })],
  settle: { text: status("Loading Docs") },
});
