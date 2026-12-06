#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - simulator CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { SimState } from "./kin-sim/types.ts";
import { instanceOf } from "./kin-verify/instance.ts";
import { addresses, controlRequest, down, panelFileSource, up } from "./kin-sim/core/instance.ts";

const HELP = `kin-sim [--instance name] <command>
  up [--seed lifecycle] [--unbranded]         start the isolated simulator
  down                          stop this simulator and its browsers
  rules set <file.json> | rules clear
  http-rules set <file.json> | http-rules clear
  tape record [path] | tape stop | tape load <path> | tape unload
  clock <scale>                 set simulation speed (0 pauses)
  offline <ms> | online | drop [conn] | stall <ms> [conn]
  client-offline <true|false>   record device network intent (runner applies it)
  faults lint [scenario id]    reject unproven declared-error copy
  faults matrix <method>       show encoded fault examples for one RPC
  prove-packed-seam            build and exercise the production seam
  agent-tapes <command>        list, benchmark, record or verify agent tapes
  scenario list | scenario apply <id>
  prove-time <scenario> <out> [390|1440] [--with-negative]
  panel [--file new.html]        print the control panel URL or write a local panel
  capture [--only ids] [--surface web|phone] [--out dir] [--reuse-instance name]
  capture --surface desktop --plan
  multi --out <new directory> [--only ids] [--width 390|1440]
  motion-review --only ids --out dir [--width 390|1440]
  coverage [run dir]             authored and captured catalogue coverage by area and state
  brand-sweep <new out dir> [id,id]  audit the instance at both web widths
  gallery <run dir> [--against <run dir>] [--sheets]
  state | methods               show simulator state or RPC contracts`;

export async function main(argv: ReadonlyArray<string>) {
  const args = [...argv];
  let name = "default";
  let seed = "lifecycle";
  for (let index = 0; index < args.length;) {
    const option = args[index];
    if (option !== "--instance" && option !== "--seed") {
      index++;
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${option} needs a value`);
    if (option === "--instance") name = value;
    else seed = value;
    args.splice(index, 2);
  }
  const [command, action, path] = args;
  if (command === undefined || command === "help" || command === "--help") {
    console.log(HELP);
    return;
  }
  const instance = instanceOf(name);
  if (command === "up") {
    const { web, server, control } = up(instance, seed, action === "--unbranded");
    console.log(`web ${web}\nserver ${server}\ncontrol ${control}`);
    return;
  }
  if (command === "down") return down(instance);
  if (command === "multi") {
    const { runMultiCli } = await import("./kin-sim/multi/cli.ts");
    return runMultiCli(args.slice(1), name);
  }
  if (command === "agent-tapes") {
    const { runAgentTapes } = await import("./kin-sim/agent-tapes/cli.ts");
    return runAgentTapes(args.slice(1));
  }
  if (command === "prove-packed-seam") {
    const { provePackedSeam } = await import("./kin-sim/core/prove-packed-seam.ts");
    return provePackedSeam();
  }
  if (command === "prove-faults") {
    const { proveFaults } = await import("./kin-sim/core/prove-faults.ts");
    return proveFaults(instance);
  }
  if (command === "faults" && action === "lint") {
    const { lintScenarios } = await import("./kin-sim/faults/lint.ts");
    return lintScenarios(path);
  }
  if (command === "faults" && action === "matrix" && path !== undefined) {
    const { faultMatrix } = await import("./kin-sim/faults/matrix.ts");
    const rules = faultMatrix()[path];
    if (rules === undefined) throw new Error(`No RPC method ${path}`);
    console.log(JSON.stringify(rules, null, 2));
    return;
  }
  if (command === "brand-sweep" && action) {
    const { runBrandSweep } = await import("./kin-sim/brand/sweep.ts");
    if (await runBrandSweep(name, action, path)) process.exitCode = 1;
    return;
  }
  if (command === "prove-web") {
    const { proveWeb } = await import("./kin-sim/core/prove-web.ts");
    return proveWeb(instance);
  }
  if (command === "prove-wire") {
    const { proveWire } = await import("./kin-sim/core/prove-wire.ts");
    return proveWire(instance);
  }
  if (command === "prove-tape") {
    const { proveTape } = await import("./kin-sim/core/prove-tape.ts");
    return proveTape(instance);
  }
  if (command === "scenario" && (action === "list" || (action === "apply" && path !== undefined))) {
    const { applyScenario, listScenarios, publicScenario } =
      await import("./kin-sim/core/scenarios.ts");
    const scenarios = await listScenarios();
    if (action === "list") {
      console.log(
        JSON.stringify(
          scenarios.map(({ scenario }) => publicScenario(scenario)),
          null,
          2,
        ),
      );
      return;
    }
    const found = scenarios.find(({ scenario }) => scenario.id === path);
    if (found === undefined) throw new Error(`No simulator scenario named ${path}`);
    const { simHandle } = await import("./kin-sim/core/handle.ts");
    console.log(JSON.stringify(await applyScenario(simHandle(instance), found), null, 2));
    return;
  }
  if (command === "prove-synth" && action !== undefined) {
    const { proveSynth } = await import("./kin-sim/core/prove-synth.ts");
    return proveSynth(instance, NodePath.resolve(action));
  }
  if (command === "prove-time") {
    const { proveTime } = await import("./kin-sim/time/prove.ts");
    return proveTime(name, args.slice(1));
  }
  if (command === "capture") {
    if (args[args.indexOf("--surface") + 1] === "desktop" && args.includes("--surface")) {
      const { runDesktopCli } = await import("./kin-sim/capture/desktop.ts");
      return runDesktopCli(args.slice(1), name);
    }
    const { runCaptureCli } = await import("./kin-sim/capture/run.ts");
    return runCaptureCli(args.slice(1));
  }
  if (command === "motion-review") {
    const { runMotionReview } = await import("./kin-sim/review/prove-web.ts");
    return runMotionReview(name, args.slice(1));
  }
  if (command === "gallery") {
    const { runGalleryCli } = await import("./kin-sim/gallery/build.ts");
    return runGalleryCli(args.slice(1));
  }
  if (command === "coverage") {
    const { canonicalCovers, coverageByKind, readCatalogue } =
      await import("./kin-sim/catalogue/index.ts");
    const { authoredSummary } = await import("./kin-sim/catalogue/summary.ts");
    const { listScenarios } = await import("./kin-sim/core/scenarios.ts");
    const { desktopCases } = await import("./kin-sim/scenarios/desktop/matrix.ts");
    const scenarios = await listScenarios();
    const manifest =
      action === undefined
        ? undefined
        : await (await import("./kin-sim/capture/manifest.ts")).readManifest(action);
    const surfaces = new Set(
      manifest
        ? [...(manifest.requested ?? []), ...manifest.captures, ...manifest.failed].map(
            (item) => item.surface,
          )
        : ["web", "desktop", "phone"],
    );
    const entries = readCatalogue().filter((entry) => surfaces.has(entry.surface));
    const authored = canonicalCovers(
      [
        ...scenarios.flatMap(({ scenario }) => scenario.covers),
        ...desktopCases.map(({ id }) => id),
      ],
      entries,
    );
    const captured = canonicalCovers(
      manifest?.captures.flatMap((item) =>
        item.covers.filter((id) => id.startsWith(item.surface + ".")),
      ) ?? [],
      entries,
    );
    const counts = coverageByKind(entries, captured);
    console.log("Area\tState\tCatalogue\tAuthored" + (manifest ? "\tCaptured" : ""));
    for (const [index, row] of coverageByKind(entries, authored).entries())
      console.log(
        `${row.area}\t${row.kind}\t${row.entries}\t${row.covered}${manifest ? "\t" + counts[index]!.covered : ""}`,
      );
    for (const row of authoredSummary(entries, authored))
      console.log(`${row.product}: ${row.authored}/${row.entries} authored`);
    console.log(
      `Total: ${entries.filter(({ id }) => authored.has(id)).length}/${entries.length} authored` +
        (manifest
          ? `; ${entries.filter(({ id }) => captured.has(id)).length}/${entries.length} captured`
          : ""),
    );
    return;
  }
  const { control } = addresses(instance);
  if (command === "panel") {
    if (action !== undefined && (action !== "--file" || path === undefined))
      throw new Error("Use panel or panel --file <new-path.html>");
    if (action === "--file" && path !== undefined) {
      const { standalonePanel } = await import("./kin-sim/panel/serve.ts");
      const destination = NodePath.resolve(path);
      NodeFS.writeFileSync(destination, standalonePanel(panelFileSource(instance)), {
        flag: "wx",
        mode: 0o600,
      });
      console.log(destination);
    } else console.log(`${control}/sim/panel`);
    return;
  }
  if (command === "tape") {
    if (action === "record" || action === "stop") {
      const state = await controlRequest<SimState>(
        control,
        "tape/record",
        "POST",
        action === "stop"
          ? { action: "stop" }
          : { action: "start", ...(path === undefined ? {} : { path: NodePath.resolve(path) }) },
      );
      console.log(action === "stop" ? "tape recording stopped" : `recording ${state.tape.path}`);
      return;
    }
    if (action === "load" && path !== undefined) {
      const state = await controlRequest<SimState>(control, "tape/load", "POST", {
        path: NodePath.resolve(path),
      });
      console.log(`loaded ${state.tape.path}`);
      return;
    }
    if (action === "unload") {
      await controlRequest(control, "tape/unload", "POST");
      console.log("tape unloaded");
      return;
    }
  }
  if (command === "clock" && action !== undefined) {
    await controlRequest(control, "clock", "POST", { scale: Number(action) });
    console.log(`clock ${action}`);
    return;
  }
  if (command === "stall" && action !== undefined) {
    await controlRequest(control, "connection", "POST", {
      action: "stall",
      ms: Number(action),
      conn: path,
    });
    return;
  }
  if (command === "client-offline" && (action === "true" || action === "false")) {
    await controlRequest(control, "connection", "POST", {
      action: "client-offline",
      offline: action === "true",
    });
    return;
  }
  if (command === "offline" && action !== undefined) {
    await controlRequest(control, "connection", "POST", { action: "offline", ms: Number(action) });
    console.log(`offline ${action}ms`);
    return;
  }
  if (command === "drop" || command === "online") {
    const value = await controlRequest<{ readonly dropped?: number }>(
      control,
      "connection",
      "POST",
      command === "drop" ? { action: "drop", conn: action } : { action: "online" },
    );
    console.log(command === "drop" ? `dropped ${value.dropped} connection(s)` : "online");
    return;
  }
  if (command === "state" || command === "methods") {
    console.log(JSON.stringify(await controlRequest(control, command), null, 2));
    return;
  }
  if (
    (command === "rules" || command === "http-rules") &&
    (action === "clear" || (action === "set" && path !== undefined))
  ) {
    const rules: unknown = action === "clear" ? [] : JSON.parse(NodeFS.readFileSync(path!, "utf8"));
    console.log(JSON.stringify(await controlRequest(control, command, "PUT", rules), null, 2));
    return;
  }
  throw new Error(`Unknown command: ${args.join(" ")}\n${HELP}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
