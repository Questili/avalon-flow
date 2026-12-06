import { failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.folder-invalid",
  title: "Files folder read: invalid",
  covers: ["phone.files.list-failed-invalid"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
