import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-failed",
  title: "Your mailbox: teammate's read failed",
  page: "connections",
  covers: ["web.your-own-mailbox.failed-asyncresult-isfailure-result", "phone.my-mailbox.failed"],
  as: "teammate",
  rules: [failed("kin.connections.mine")],
  text: "Couldn't load your mailbox",
  phone: "Settings → Your mailbox",
});
