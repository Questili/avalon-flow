import { failure, failureText, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.import-problem",
  title: "A rejected CSV check gives an explanation",
  covers: ["phone.import.problem"],
  open: { web: "clients?open=import", phone: "Clients → Import a file → choose an invented CSV" },
  rules: [failure("kin.import.check", "invalid")],
  steps: [type('css=input[type="file"]', "Silverleaf clients.csv")],
  settle: { text: failureText("invalid", "") },
});
