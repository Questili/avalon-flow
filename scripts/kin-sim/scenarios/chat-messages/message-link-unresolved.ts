import { backlogScene } from "./fixtures.ts";

const label = "Unlisted proof schedule";
export default backlogScene(
  "message-link-unresolved",
  "A missing in-app link label remains readable",
  {
    covers: ["web.message-markdown.offline-link-null"],
    messages: [
      { body: `Start with the [${label}](t3-context://v1/kin-link/0) at the front desk.` },
    ],
    settle: { text: label },
  },
);
