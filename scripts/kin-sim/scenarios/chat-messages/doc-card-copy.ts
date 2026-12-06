import { KinRecordId, KinRecordKey, type KinDocCardState } from "@t3tools/contracts";
import { at, backlogScene } from "./fixtures.ts";

const title = "Paper catalogue release notes";
export default backlogScene("doc-card-copy", "Copying the text from a short draft card", {
  covers: ["web.chat-cards.toast-success-kin-docs-textcopied"],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "doc",
        state: {
          recordId: KinRecordId.make("sim-paper-catalogue"),
          key: KinRecordKey.make("D-17"),
          title,
          version: 1,
          change: {
            at,
            by: { _tag: "system" },
            kind: "created",
            summary: "Started the release notes",
          },
          previousVersion: null,
          draft: { kind: "post", text: "New matte cover proofs finish Thursday." },
        } satisfies KinDocCardState,
      },
    },
  ],
  steps: [{ do: "tap", target: "Copy text" }],
  settle: { text: "Text copied" },
});
