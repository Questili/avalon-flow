import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "phone-apps-loading",
  title: "Phone apps: report still loading",
  page: "host",
  covers: ["web.avalon-flow-s-computer-phone-apps.loading-builds-null"],
  rules: [held("kin.app.builds")],
  steps: [skeleton("Phone apps")],
});
