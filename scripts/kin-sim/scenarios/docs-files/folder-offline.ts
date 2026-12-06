import { failure, failureText, scenario } from "./support.ts";

const fault = "offline";

export default scenario({
  id: "docs-files.folder-offline",
  title: "Files folder read: offline",
  covers: ["phone.files.list-failed-offline"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
