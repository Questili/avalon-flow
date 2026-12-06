import { button, failure, failureText, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-refused",
  title: "A refused move shows its error inside the destination picker",
  covers: ["web.files.failed-problem-null", "web.files.banner-error-2"],
  open: { web: "files", phone: "Docs → Files → Clients actions → Move to… → Company → Move here" },
  rules: [failure("kin.files.move", "refused")],
  steps: [
    tap(button("More actions for Clients")),
    tap("menuitem=Move to…"),
    tap(button("Company")),
    tap(button("Move here")),
  ],
  settle: { text: failureText("refused", "") },
});
