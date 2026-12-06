// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- writes isolated browser review packets and CLI status.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { hostAudit, requireFreeDisk } from "../capture/host-audit.ts";
import { readHost } from "../capture/host.ts";
import { writeJson } from "../capture/manifest.ts";
import { runWeb, signInWeb } from "../capture/web.ts";
import { listScenarios } from "../core/scenarios.ts";

export async function runMotionReview(instance: string, args: readonly string[]) {
  const { values } = NodeUtil.parseArgs({
    args: [...args],
    options: {
      out: { type: "string" },
      only: { type: "string" },
      width: { type: "string", default: "390" },
    },
  });
  const { out, only, width } = values;
  if (!out || !only || (width !== "390" && width !== "1440"))
    throw new Error(
      "Use --instance <kin-sim name> --out <fresh directory> --only <id,id> [--width 390|1440]",
    );
  await requireFreeDisk(10);
  const all = await listScenarios();
  const selected = only.split(",").map((id) => {
    const entry = all.find(({ scenario }) => scenario.id === id);
    if (!entry?.scenario.motion || !entry.scenario.open.web || entry.scenario.as !== "owner")
      throw new Error(`Need an owner web motion scenario: ${id}`);
    return entry;
  });
  await NodeFSP.mkdir(NodePath.resolve(out));
  const audit = await hostAudit();
  const host = await readHost(instance, process.env, true);
  const pose = {
    width: Number(width),
    height: width === "390" ? 844 : 900,
    theme: "light",
  } as const;
  const signedIn = await signInWeb(host, selected[0]!.scenario);
  try {
    for (const { path, scenario } of selected) {
      const dir = NodePath.resolve(out, scenario.id);
      const result = await runWeb(host, signedIn, scenario, path, pose, dir, audit);
      await writeJson(NodePath.resolve(dir, "provenance.json"), {
        scenario: scenario.id,
        intent: scenario.title,
        role: scenario.as,
        pose,
        commit: NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
          encoding: "utf8",
        }).trim(),
        browser: signedIn.browser.version(),
        witness: result.witness,
        ruleHits: result.ruleHits,
        reducedMotion: "no-preference",
        build: host.brand?.variant ?? "unknown",
        ...(host.brand ? { brand: host.brand } : {}),
      });
      console.log(`ok ${scenario.id} via ${result.witness.join(", ")}`);
    }
  } finally {
    await signedIn.browser.close();
  }
}
