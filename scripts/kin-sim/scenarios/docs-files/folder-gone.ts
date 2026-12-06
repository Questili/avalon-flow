import { failure, failureText, scenario } from "./support.ts";

const fault = "gone";

export default scenario({
  id: "docs-files.folder-gone",
  title: "Files folder read: gone",
  covers: ["phone.files.list-failed-gone"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
