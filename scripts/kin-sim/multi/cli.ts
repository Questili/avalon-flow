// oxlint-disable effecttsgo/node-builtin-import -- the CLI accepts its own external artifact directory.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ROOT, LIVE_T3, isInside } from "../../kin-verify/instance.ts";
import { access } from "../scenarios/_multi/access.ts";
import { chatScenarios } from "../scenarios/_multi/chat.ts";
import { recovery } from "../scenarios/_multi/recovery.ts";
import { edits } from "../scenarios/_multi/edits.ts";
import { run } from "./run.ts";

const scenarios = [...edits, ...access, ...chatScenarios, ...recovery];
export async function runMultiCli(argv: readonly string[], name: string) {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]!;
    const value = argv[index + 1];
    if (!["--out", "--only", "--width"].includes(flag) || !value || args.has(flag))
      throw new Error(`Unknown, duplicate, or incomplete flag: ${flag}`);
    args.set(flag, value);
  }
  const selected = args.get("--only")?.split(",");
  if (selected?.some((id) => !scenarios.some((scenario) => scenario.id === id)))
    throw new Error("Unknown paired scenario");
  const out = args.get("--out");
  const width = args.get("--width");
  if (!out || (width !== undefined && width !== "1440" && width !== "390"))
    throw new Error(
      "Usage: node scripts/kin-sim.ts --instance w5races multi --out <new directory outside checkout> [--only id,id] [--width 1440|390]",
    );
  const target = NodePath.resolve(out);
  const directory = NodePath.join(
    await NodeFSP.realpath(NodePath.dirname(target)),
    NodePath.basename(target),
  );
  if (isInside(directory, ROOT) || isInside(directory, LIVE_T3))
    throw new Error("Use an external, non-live output directory");
  await NodeFSP.mkdir(directory);
  const result = await run(
    name,
    scenarios.filter(({ id }) => !selected || selected.includes(id)),
    width ? [Number(width)] : [1440, 390],
    directory,
  );
  if (result) process.exitCode = 1;
}
