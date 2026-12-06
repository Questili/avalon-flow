import { type KinFileItem, KinFilesChangeResult, KinFilesListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../types.ts";
import { rule } from "./support.ts";

const decodeList = Schema.decodeUnknownSync(KinFilesListResult);
const decodeChange = Schema.decodeUnknownSync(KinFilesChangeResult);

export const listFiles = async (sim: SimHandle, payload?: unknown) =>
  decodeList(await sim.rpc("owner", "kin.files.list", payload));

export async function folderInRoot(sim: SimHandle, name: string) {
  const root = await listFiles(sim);
  const folder = root.items.find((item) => item.name === name && item.kind === "folder");
  if (folder !== undefined) return folder;
  const trashed = (await listFiles(sim, { view: "trash" })).items.find(
    (item) => item.name === name && item.kind === "folder" && item.parentId === root.folder?.id,
  );
  if (trashed !== undefined) {
    await sim.rpc("owner", "kin.files.restore", { ids: [trashed.id] });
    return trashed;
  }
  if (root.folder === undefined) throw new Error("Files must be switched on for this scenario");
  const made = decodeChange(
    await sim.rpc("owner", "kin.files.makeFolder", { parentId: root.folder.id, name }),
  );
  const madeFolder = made._tag === "changed" ? made.items[0] : undefined;
  if (madeFolder === undefined) throw new Error("The scenario folder was not created");
  return madeFolder;
}

export async function trashFixture(sim: SimHandle, name: string) {
  const folder = await folderInRoot(sim, name);
  await sim.rpc("owner", "kin.files.trash", { ids: [folder.id] });
}

const at = "2026-12-04T08:30:00.000Z";
const system = { _tag: "system" } as const;
export const fixtureRoot = {
  id: "F-8900000000",
  kind: "folder",
  name: "",
  parentId: null,
  audience: "team",
  changedAt: at,
  changedBy: system,
} as const;

export function paper(index: number, name: string) {
  return {
    ...fixtureRoot,
    id: "F-" + (8_900_000_100 + index),
    kind: "file" as const,
    name,
    parentId: fixtureRoot.id,
    bytes: 87_550,
    mimeType: "application/pdf",
  };
}

export function folderRows(items: ReadonlyArray<typeof KinFileItem.Encoded>) {
  return rule("kin.files.list", {
    kind: "replace",
    value: { folder: fixtureRoot, path: [], items },
  });
}

export const manyPapers = Array.from({ length: 160 }, (_, index) =>
  paper(
    index,
    `${String(index + 1).padStart(3, "0")} — Starlit Archive material approvals and the winter exhibition wall labels with the last round of handwritten corrections.pdf`,
  ),
);

export function trashRows(items: ReadonlyArray<typeof KinFileItem.Encoded>) {
  return rule(
    "kin.files.list",
    {
      kind: "replace",
      value: {
        path: [],
        items: items.map((item) => ({ ...item, trashed: { at, by: system, daysLeft: 28 } })),
      },
    },
    { view: "trash" },
  );
}
