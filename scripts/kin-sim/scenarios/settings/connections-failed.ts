import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "connections-failed",
  title: "Connections: company mail list failed",
  page: "connections",
  covers: [
    "web.settings-connections.failed-const-answering-host-tag-host-host-connected-asyncres",
    "web.settings-connections.failed-failed-asyncresult-isfailure-result",
    "web.settings-connections.failed-props-failed",
    "phone.connections.failed",
  ],
  rules: [failed("kin.connections.list")],
  text: "Couldn't load your accounts.",
  phone: "Old link: kin/:env/:org/connections",
});
