import { answer, settings } from "./fixtures.ts";

export default settings({
  webStateProof: { kind: "ordinary-state" },
  name: "phone-apps-empty",
  title: "Phone apps: no recent devices",
  page: "host",
  covers: ["web.avalon-flow-s-computer-phone-apps.empty-builds-phones-length-0"],
  rules: [
    answer("kin.app.builds", {
      minimumLevel: null,
      links: { ios: false, android: false },
      phones: [],
    }),
  ],
  text: "No phone has opened Avalon Flow in the last 30 days.",
});
