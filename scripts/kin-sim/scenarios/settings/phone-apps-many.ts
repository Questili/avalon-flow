import { answer, settings } from "./fixtures.ts";

export default settings({
  name: "phone-apps-many",
  title: "Phone apps: long device list with legacy builds",
  page: "host",
  covers: ["web.avalon-flow-s-computer-phone-apps.empty-builds-phones-length-0.huge"],
  rules: [
    answer("kin.app.builds", {
      minimumLevel: 5,
      links: { ios: true, android: true },
      phones: Array.from({ length: 160 }, (_, n) => ({
        person: `Paper Catalogue Contributor ${n + 1}`,
        os: n % 2 ? "ios" : "android",
        version: "1.0.0",
        level: n % 3 === 0 ? null : 5,
        lastSeenAt: "2026-12-01T09:00:00.000Z",
        below: n % 3 === 0,
      })),
    }),
  ],
  text: "Paper Catalogue Contributor 160",
});
