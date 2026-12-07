import { failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.history-refused-device",
  title: "History read: refused device",
  covers: ["web.doc-page.failed-kin-docs-historyfailed.refused-device"],
  open: {
    web: "docs?doc=D-10&history=true",
    phone: "Docs → Lumen Grove booking app: brief → History",
  },
  rules: [failure("kin.docs.history", fault)],
  settle: { text: failureText(fault, "Couldn't load the history") },
});
