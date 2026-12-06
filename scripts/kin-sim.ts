#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - simulator CLI.
import * as NodeFS from "node:fs";
import { instanceOf } from "./kin-verify/instance.ts";
import { addresses, controlRequest, down, up } from "./kin-sim/core/instance.ts";

const HELP = `kin-sim [--instance name] <command>
  up [--seed lifecycle]         start the isolated simulator
  down                          stop this simulator and its browsers
  rules set <file.json> | rules clear
  clock <scale>                 set simulation speed (0 pauses)
  offline <ms> | online | drop [conn]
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
    const { web, server, control } = up(instance, seed);
    console.log(`web ${web}\nserver ${server}\ncontrol ${control}`);
    return;
  }
  if (command === "down") return down(instance);
  if (command === "prove-web") {
    const { proveWeb } = await import("./kin-sim/core/prove-web.ts");
    return proveWeb(instance);
  }
  if (command === "prove-wire") {
    const { proveWire } = await import("./kin-sim/core/prove-wire.ts");
    return proveWire(instance);
  }
  const { control } = addresses(instance);
  if (command === "clock" && action !== undefined) {
    await controlRequest(control, "clock", "POST", { scale: Number(action) });
    console.log(`clock ${action}`);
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
  if (command === "rules" && (action === "clear" || (action === "set" && path !== undefined))) {
    const rules: unknown = action === "clear" ? [] : JSON.parse(NodeFS.readFileSync(path!, "utf8"));
    console.log(JSON.stringify(await controlRequest(control, "rules", "PUT", rules), null, 2));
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
