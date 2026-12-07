import { backlogScene } from "./fixtures.ts";

export default backlogScene(
  "draft-page-streaming",
  "A draft with laid-out headings while the agent writes",
  {
    covers: ["web.message-rows.variant-kinpageshape-text-page-text-row-draft-text"],
    messages: [{ by: "viewer", body: "Draft the instructions for proof collection." }],
    draft: [
      "## Cover collection",
      "Bring the stamped reference sheet for the new cover stock.",
      "",
      "## At the studio",
      "Leave the signed control copy at reception, then ask for the",
    ].join("\n"),
    settle: { text: "Leave the signed control copy" },
  },
);
