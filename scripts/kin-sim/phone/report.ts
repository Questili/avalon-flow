// @effect-diagnostics globalConsole:off -- emits the operator's scenario ledger.
import { listScenarios } from "../capture/run.ts";
import { readManifest } from "../capture/manifest.ts";
import { planPhone } from "./plan.ts";

const safe = (value: string) => value.replaceAll("|", "\\|").replaceAll(/[\r\n]+/g, " ");

export async function reportPhone(run: string) {
  const manifest = await readManifest(run);
  const scenarios = (await listScenarios()).filter(({ scenario }) => scenario.open.phone);
  const counts = { captured: 0, failed: 0, unavailable: 0, pending: 0 };
  const rows = scenarios.map(({ scenario }) => {
    const captures = manifest.captures.filter(
      (row) => row.surface === "phone" && row.scenario === scenario.id,
    );
    const failures = manifest.failed.filter(
      (row) => row.surface === "phone" && row.scenario === scenario.id,
    );
    let preflight: string | undefined;
    try {
      planPhone(scenario, process.env.KIN_SIM_PHONE_SCHEME ?? "unused-dev");
    } catch (error) {
      preflight = (error as Error).message;
    }
    const why = [...new Set(failures.map(({ error }) => error.replace(/^Error: /, "")))].join("; ");
    const status =
      captures.length === 4
        ? "captured"
        : preflight?.startsWith("Cannot run:")
          ? "unavailable"
          : failures.length > 0 || preflight
            ? "failed"
            : "pending";
    counts[status]++;
    const reason =
      status === "captured"
        ? "Four measured poses"
        : why ||
          (preflight
            ? `Preflight, no device action: ${preflight}`
            : "Not yet attempted or did not finish");
    return `| \`${safe(scenario.id)}\` | ${status === "unavailable" ? "cannot run" : status} | ${captures.length}/4 | ${safe(reason)} |`;
  });
  return [
    "# Native scenario ledger",
    "",
    `Snapshot of ${scenarios.length} scenario IDs. ${counts.captured} captured, ${counts.failed} failed, ${counts.unavailable} cannot run, ${counts.pending} pending.`,
    "",
    "A scenario counts as captured only once all four variants have measured pictures.",
    "A preflight failure means no device action was attempted, not a product failure.",
    "",
    "| Scenario | Status | Poses | Reason |",
    "| --- | --- | ---: | --- |",
    ...rows,
    "",
  ].join("\n");
}

if (import.meta.main) {
  const run = process.argv[2];
  if (!run) throw new Error("Usage: report.ts <capture run directory>");
  console.log(await reportPhone(run));
}
