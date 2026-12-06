import { KinDocDetail, KinDocsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimScenario } from "./types.local.ts";

const method = "kin.docs.delete";
const decodeList = Schema.decodeUnknownSync(Schema.toCodecJson(KinDocsListResult));
const codec = Schema.toCodecJson(KinDocDetail);
const decode = Schema.decodeUnknownSync(codec);
const documentName = "Lumen Grove booking app: brief";

export const undoOffered = {
  id: "other.undo-toast.offered",
  title: "Docs: deleting a brief shows an Undo action",
  covers: ["web.undo-toast-kin.toast-success-kin-work-copy-undo"],
  as: "owner",
  open: {
    web: "/kin/$environmentId/$orgId/docs",
    phone: "Open Docs › Lumen Grove booking app: brief › Doc actions › Delete",
  },
  async setup(sim) {
    const find = async (archived: boolean) => {
      const { docs } = decodeList(
        await sim.rpc("owner", "kin.docs.list", { text: documentName, archived }),
      );
      return docs.find(({ title }) => title === documentName)?.key;
    };
    const key = (await find(false)) ?? (await find(true));
    if (key === undefined) throw new Error("Expected the lifecycle seed's booking brief");
    const doc = decode(await sim.rpc("owner", "kin.docs.get", { key }));
    if (doc.deleted !== undefined || doc.archived) {
      await sim.rpc("owner", method, { key, deleted: false });
    }
  },
  steps: [
    { do: "tap", target: documentName },
    { do: "tap", target: "Doc actions" },
    { do: "tap", target: "Delete" },
  ],
  settle: { text: `Deleted ${documentName}` },
} satisfies SimScenario;

export const undoCompleted = {
  ...undoOffered,
  id: "other.undo-toast.completed",
  title: "Docs: undoing the delete names the restored brief",
  covers: ["web.undo-toast-kin.toast-success-done"],
  steps: [...undoOffered.steps, { do: "tap", target: "Undo" }],
  settle: { text: `Restored ${documentName}` },
} satisfies SimScenario;
