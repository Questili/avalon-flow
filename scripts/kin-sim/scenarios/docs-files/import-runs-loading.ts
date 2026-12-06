import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-runs-loading",
  title: "Earlier imports wait for the host",
  covers: [
    "web.import-a-file.loading-runs-tag-loading",
    "web.import-a-file.loading-kin-import-earlier",
    "phone.import.runs-loading",
  ],
  open: { web: "clients?open=import", phone: "Clients → Import a file" },
  rules: [rule("kin.import.runs", { kind: "delay", ms: 15_000 })],
  settle: { text: 'css=section[aria-label="Earlier imports"] [data-slot=skeleton]' },
});
