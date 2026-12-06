import { failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.history-gone",
  title: "The history read fails while the document stays open",
  covers: ["web.doc-page.failed-kin-docs-historyfailed.busy"],
  open: {
    web: "docs?doc=D-10&history=true",
    phone: "Docs → Lumen Grove booking app: brief → History",
  },
  rules: [failure("kin.docs.history", fault)],
  settle: { text: failureText(fault, "Couldn't load the history") },
});
