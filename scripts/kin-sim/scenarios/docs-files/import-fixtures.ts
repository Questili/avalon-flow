import { KinImportRuns } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../types.ts";
import { button, tap, chooseFile } from "./support.ts";

export const importWeb = "clients?open=import";
export const importPhone = "Clients → Import a file";
const fileName = "Silverleaf clients.csv";

export const csv = chooseFile("choose one", fileName);
export const checkCsv = [csv, tap(button("Check 1 row"))] as const;
export const importCsv = [...checkCsv, tap(button("Import"))] as const;
const decodeRuns = Schema.decodeUnknownSync(KinImportRuns);

export async function resetImport(sim: SimHandle) {
  const { runs } = decodeRuns(await sim.rpc("owner", "kin.import.runs"));
  const active = runs.find((run) => run.file === fileName && run.undone === null);
  if (active !== undefined) await sim.rpc("owner", "kin.import.undo", { batch: active.batch });
}
