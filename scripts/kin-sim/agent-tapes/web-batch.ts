// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- isolated branded visual proof.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Instance } from "../../kin-verify/instance.ts";
import { hostAudit } from "../capture/host-audit.ts";
import { instanceBrand } from "../core/instance.ts";
import { requireMotionBrand } from "../review/prove-web.ts";
import { verifyReplay } from "./replay.ts";

export const visualPlan = [
  { id: "one-line", anchor: "contains:The proof is ready.", motion: true },
  { id: "handover" },
  { id: "mixed-markdown", motion: true },
  { id: "roster" },
  { id: "handoff-reads" },
  { id: "missing-record" },
  { id: "launch-choice", width: 390, anchor: "button:Keep Friday", motion: true },
  { id: "refuse-secret" },
  { id: "arabic-review", width: 390, anchor: "contains:وقتكم", motion: true },
  { id: "proof-noted", width: 390, anchor: "contains:Noted Ambermill" },
  { id: "got-it", anchor: "contains:Got it.", motion: true },
  { id: "studio-runbook" },
  { id: "responsive-matrix", width: 390, motion: true },
  { id: "wide-url", width: 390 },
  { id: "bad-format" },
  { id: "multiline-code" },
  { id: "choice-mid-reply", width: 390 },
  { id: "stop-handover" },
  { id: "hebrew-summary", width: 390 },
  { id: "emoji-check", width: 390 },
] satisfies ReadonlyArray<{ id: string; anchor?: string; motion?: boolean; width?: number }>;

export async function webBatch(instance: Instance, tapes: string, out: string, ids?: string) {
  requireMotionBrand(instanceBrand(instance));
  const selection = ids?.split(",");
  const shots =
    selection === undefined
      ? visualPlan
      : selection.map((id) => {
          const pose = visualPlan.find((plan) => plan.id === id);
          if (pose === undefined) throw new Error(`Unknown proof pose: ${id}`);
          return pose;
        });
  const audit = await hostAudit();
  const outcomes: Record<string, { result: string; detail?: string }> = {};
  NodeFS.mkdirSync(out, { recursive: true });
  for (const { id, width, anchor, motion } of shots) {
    try {
      await verifyReplay(instance, NodePath.join(tapes, `${id}.ndjson`), {
        out,
        audit,
        ...(width === undefined ? {} : { width }),
        ...(anchor === undefined ? {} : { anchor }),
        ...(motion === true ? { motion: NodePath.join(out, "motion", id) } : {}),
      });
      outcomes[id] = { result: "matched" };
      console.log(`web matched: ${id}`);
    } catch (error) {
      const detail =
        error instanceof Error
          ? (error.message.split("\n")[0] ?? error.message)
          : "Unknown replay failure";
      outcomes[id] = { result: "failed", detail };
      console.error(`web failed: ${id}: ${detail}`);
    }
    NodeFS.writeFileSync(NodePath.join(out, "web-ledger.json"), JSON.stringify(outcomes, null, 2));
  }
  if (Object.values(outcomes).some(({ result }) => result !== "matched"))
    throw new Error("One or more branded replay poses failed");
}
