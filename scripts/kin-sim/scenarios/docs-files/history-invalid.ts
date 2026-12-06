import { failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.history-invalid",
  title: "History read: invalid",
  covers: ["web.doc-page.failed-kin-docs-historyfailed.invalid"],
  open: {
    web: "docs?doc=D-10&history=true",
    phone: "Docs → Lumen Grove booking app: brief → History",
  },
  rules: [failure("kin.docs.history", fault)],
  settle: { text: failureText(fault, "Couldn't load the history") },
});
