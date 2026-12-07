import { otherWebProof } from "./proof-expectations.ts";
import { KinRecordDetail } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const key = "W-1";
const method = "kin.work.get";
const codec = Schema.toCodecJson(KinRecordDetail);
const decode = Schema.decodeUnknownSync(codec);
const encode = Schema.encodeSync(codec);
const latest = "Wait for the paper proofs before releasing the next print batch.";
const previous = "Ask the printer for the first paper proof.";

export default {
  id: "other.confirm.restore-notes-pending",
  webProof: otherWebProof("other.confirm.restore-notes-pending"),
  title: "Task brief: restoring previous notes holds the Restore control",
  covers: ["web.confirm-dialog-kin.pending-kin-notes-restore"],
  as: "owner",
  open: {
    web: `/kin/$environmentId/$orgId/tasks?task=${key}`,
    phone: "Open Tasks, then Design the booking flow screens › Brief › 1 earlier version",
  },
  async setup(sim) {
    const item = decode(await sim.rpc("owner", method, { key }));
    const rule = replace(
      method,
      encode({
        ...item,
        notes: latest,
        changes: [
          {
            seq: 1,
            at: "2026-12-03T10:00:00.000Z",
            by: { _tag: "system" },
            via: "owner",
            kind: "updated",
            fields: [{ field: "notes", from: previous, to: latest }],
          },
        ],
      }),
    );
    await sim.setRules([
      { ...rule, match: { method, payloadContains: { key } } },
      {
        ...hang("kin.work.update"),
        match: { method: "kin.work.update", payloadContains: { key, notes: previous } },
      },
    ]);
  },
  steps: [
    { do: "tap", target: "1 earlier version" },
    { do: "tap", target: "Restore" },
    { do: "tap", target: "Restore this version of the notes? › Restore" },
  ],
  settle: { text: previous },
} satisfies SimScenario;
