import { answer, settings } from "./fixtures.ts";

export default settings({
  name: "phone-apps-below-minimum",
  title: "Phone apps: one seen phone is below the minimum",
  page: "host",
  covers: [
    "web.avalon-flow-s-computer-phone-apps.empty-builds-phones-length-0.one",
    "web.avalon-flow-s-computer-phone-apps.variant-phone-below",
  ],
  rules: [
    answer("kin.app.builds", {
      minimumLevel: 5,
      links: { ios: false, android: false },
      phones: [
        {
          person: "Wren Bell",
          os: "ios",
          version: "1.0.0",
          level: 3,
          lastSeenAt: "2026-12-01T09:00:00.000Z",
          below: true,
        },
      ],
    }),
  ],
  text: "Wren Bell",
});
