import { failure, failureText, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-runs-failed",
  title: "Earlier imports fail and offer Retry",
  covers: [
    "web.import-a-file.failed-kin-import-earlier.offline",
    "phone.import.runs-failed-offline",
  ],
  open: { web: "clients?open=import", phone: "Clients → Import a file" },
  rules: [failure("kin.import.runs", "offline")],
  settle: { text: failureText("offline", "Earlier imports") },
});
