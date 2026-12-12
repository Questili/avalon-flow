// oxlint-disable effecttsgo/node-builtin-import -- the standalone CLI drives local executables and artifact files.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

export function parseDeviceArgv(value: string): readonly [string, ...string[]] {
  const raw = value.trimStart().startsWith("[") ? (JSON.parse(value) as unknown) : [value];
  if (
    !Array.isArray(raw) ||
    !raw.every((part): part is string => typeof part === "string") ||
    !raw[0] ||
    !NodePath.isAbsolute(raw[0])
  ) {
    throw new Error(
      "KIN_SIM_AGENT_DEVICE must be an absolute bound launcher path or a JSON argv array with its exact target flags",
    );
  }
  return [raw[0], ...raw.slice(1)];
}

export function device(input: string) {
  const [command, ...target] = parseDeviceArgv(input);
  return (args: readonly string[]) =>
    NodeChildProcess.execFileSync(command, [...args, ...target], {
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
