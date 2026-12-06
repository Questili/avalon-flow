import { failure, failureText, scenario } from "./support.ts";

const fault = "offline";

export default scenario({
  id: "docs-files.history-offline",
  title: "History read: offline",
  covers: [
    "web.doc-page.failed-kin-docs-historyfailed.offline",
    "web.doc-page.variant-where-history-true-doc-null",
    "web.doc-page.sheet-kin-docs-history",
    "phone.doc-history.failed",
  ],
  open: {
    web: "docs?doc=D-10&history=true",
    phone: "Docs → Lumen Grove booking app: brief → History",
  },
  rules: [failure("kin.docs.history", fault)],
  settle: { text: failureText(fault, "Couldn't load the history") },
});
