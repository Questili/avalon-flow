import { failure, failureText, scenario } from "./support.ts";

const fault = "changed";

export default scenario({
  id: "docs-files.folder-changed",
  title: "Files folder read: changed",
  covers: ["phone.files.list-failed-conflict"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
