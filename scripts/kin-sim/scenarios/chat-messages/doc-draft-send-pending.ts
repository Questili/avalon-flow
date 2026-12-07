import { KinPersonId, KinRecordId, KinRecordKey, type KinDocCardState } from "@t3tools/contracts";
import { at, backlogScene, hold } from "./fixtures.ts";

export default backlogScene("doc-draft-send-pending", "Teammate sending a draft up for approval", {
  as: "teammate",
  covers: ["web.chat-cards.pending-kin-docs-sending"],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "doc",
        state: {
          recordId: KinRecordId.make("sim-workshop-announcement"),
          key: KinRecordKey.make("D-18"),
          title: "Workshop announcement",
          version: 1,
          change: {
            at,
            by: { _tag: "system" },
            kind: "created",
            summary: "Set up the first draft",
          },
          previousVersion: null,
          draft: {
            kind: "post",
            text: "The Ambermill workshop opens Friday for a preview.",
            sendTo: { personId: KinPersonId.make("kin-default-owner"), name: "Rhea Kapoor" },
          },
        } satisfies KinDocCardState,
      },
    },
  ],
  rules: [hold("draft-sent-up-hung", "kin.docs.sendUp")],
  steps: [
    { do: "tap", target: "Send to Rhea Kapoor" },
    { do: "wait", target: "rule:draft-sent-up-hung" },
  ],
  settle: { text: "Sending…" },
});
