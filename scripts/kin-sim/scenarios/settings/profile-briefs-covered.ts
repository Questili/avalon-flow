import { answer, settings } from "./fixtures.ts";

const scenario = settings({
  name: "profile-briefs-covered",
  title: "Profile: today's brief covers the afternoon check-in",
  page: "profile",
  covers: ["web.briefs-settings.variant-brief-on-kincoveredline-brief-null"],
  rules: [
    answer("kin.briefs.list", {
      zone: "UTC",
      briefs: [
        { kind: "morning", at: "09:30", days: [1, 2, 3, 4, 5], around: true, on: true },
        {
          kind: "afternoon",
          at: "14:00",
          days: [1, 2, 3, 4, 5],
          around: true,
          on: true,
          coveredToday: "morning",
        },
      ],
    }),
  ],
  text: "Covered by today's brief",
});

export default {
  ...scenario,
  webProof: {
    ...scenario.webProof,
    witness: [
      {
        target: `css=[data-slot="kin-settings-row"]:has-text("Covered by today's brief")`,
        scroll: true,
      },
    ],
  },
};
