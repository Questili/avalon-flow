import { KinDocDetail, type KinDocCardState } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { at, backlogScene, chatScenario } from "./fixtures.ts";

const decodeDoc = Schema.decodeUnknownSync(KinDocDetail);
const name = "doc-card-copy-long";
const title = "Copy text reads the pinned draft version first";
const scene = {
  covers: ["web.chat-cards.toast-success-kin-docs-textcopied-2"],
  steps: [
    { do: "tap", target: "Copy text" },
    { do: "wait", target: "rule:long-draft-version" },
  ],
  settle: { text: "Text copied" },
} as const;

export default chatScenario(name, title, {
  ...scene,
  setup: async (sim) => {
    const saved = await sim.rpc("owner", "kin.docs.get", { key: "D-7" });
    const doc = decodeDoc(saved);
    const { recordId, key, version } = doc;
    await backlogScene(name, title, {
      ...scene,
      messages: [{ body: "" }],
      cards: [
        {
          row: 0,
          widget: {
            type: "doc",
            state: {
              recordId,
              key,
              title: version.title,
              version: version.version,
              change: { at, by: { _tag: "system" }, kind: "created", summary: "First draft" },
              previousVersion: null,
              draft: {
                kind: "proposal",
                text: doc.body.slice(0, 80),
                whole: { version: version.version, chars: doc.body.length },
              },
            } satisfies KinDocCardState,
          },
        },
      ],
      rules: [
        {
          id: "long-draft-version",
          match: { method: "kin.docs.get", payloadContains: { key, version: version.version } },
          action: { kind: "replace", value: saved },
        },
      ],
    }).setup?.(sim);
  },
});
