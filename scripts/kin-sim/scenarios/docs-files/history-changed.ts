import { failure, failureText, scenario } from "./support.ts";

const fault = "changed";

export default scenario({
  id: "docs-files.history-changed",
  title: "History read: changed",
  covers: ["web.doc-page.failed-kin-docs-historyfailed.changed"],
  open: {
    web: "docs?doc=D-10&history=true",
    phone: "Docs → Lumen Grove booking app: brief → History",
  },
  rules: [failure("kin.docs.history", fault)],
  settle: { text: failureText(fault, "Couldn't load the history") },
});
