import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-private-now",
  title: "A teammate opens a doc recently kept to owners",
  as: "teammate",
  covers: ["web.doc-page.notice-kin-docs-privatenow", "phone.doc.private-now"],
  open: { web: "docs?doc=D-10", phone: "Saved link to Lumen Grove booking app: brief" },
  rules: [
    rule(
      "kin.docs.get",
      {
        kind: "fail",
        error: {
          _tag: "KinChatError",
          reason: "not_found",
          privateNow: { by: "Rhea" },
          message: "The brief is private now.",
        },
      },
      { key: "D-10" },
    ),
  ],
  settle: { text: "This doc is private now" },
});
