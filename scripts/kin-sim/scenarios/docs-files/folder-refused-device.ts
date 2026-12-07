import { failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.folder-refused-device",
  title: "Files folder read: refused device",
  covers: ["phone.files.list-failed-device-refused"],
  open: { web: "files", phone: "Docs \u2192 Files" },
  rules: [failure("kin.files.list", fault)],
  settle: { text: failureText(fault, "Couldn't open this folder") },
});
