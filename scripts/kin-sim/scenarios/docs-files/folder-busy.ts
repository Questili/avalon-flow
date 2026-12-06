import { failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.folder-busy",
  title: "Files folder read: busy",
  covers: ["phone.files.list-failed-busy"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
