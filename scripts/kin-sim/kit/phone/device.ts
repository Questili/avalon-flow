// @effect-diagnostics nodeBuiltinImport:off - the standalone CLI drives local executables and artifact files.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

export function device(command: string) {
  if (!NodePath.isAbsolute(command))
    throw new Error("Pass the absolute bound launcher from device_open");
  return (args: readonly string[]) =>
    NodeChildProcess.execFileSync(command, args, {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: 120_000,
    });
}

export function safePort(input: string) {
  const port = Number(input);
  if (!/^\d+$/.test(input) || port < 1 || port > 65535) throw new Error("Invalid --metro-port");
  return port;
}
