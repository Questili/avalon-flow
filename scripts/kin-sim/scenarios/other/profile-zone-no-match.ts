import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.profile-zone.no-match",
  title: "Working hours: no time zones match the input",
  covers: ["web.time-zone-combobox.popover-kin-time-zone-no-match"],
  as: "teammate",
  open: {
    web: "/kin?settings=profile",
    phone: "Open Settings, Profile, then Working hours and the Time zone picker",
  },
  steps: [
    { do: "tap", target: "Working hours" },
    { do: "scroll", target: "Edit profile › Quiet from" },
    { do: "type", target: "Time zone", value: "Paper catalogue time" },
  ],
  settle: { text: "No time zone matches that." },
} satisfies SimScenario;
