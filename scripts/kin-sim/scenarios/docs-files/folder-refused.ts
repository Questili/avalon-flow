import { failure, failureText, scenario } from "./support.ts";

const fault = "refused";

export default scenario({
  id: "docs-files.folder-refused",
  title: "Files folder read: refused",
  covers: ["phone.files.list-failed-not-allowed"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
