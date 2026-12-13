// oxlint-disable effecttsgo/node-builtin-import -- inspects a boss-owned transcript and canonical picture paths.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { SessionPaths } from "./journal.ts";
import { workerInput, words } from "./shell.ts";

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function calls(row: unknown) {
  const event = object(row);
  if (!event) return [];
  const message = object(event.message);
  if (Array.isArray(message?.content))
    return message.content.flatMap((value: unknown) => {
      const call = object(value);
      return call?.type === "tool_use" ? [call] : [];
    });
  return event.type === "tool_use" || (typeof event.name === "string" && "input" in event)
    ? [event]
    : [];
}

async function pictureAllowed(dir: string, file: string) {
  if (
    !NodePath.isAbsolute(file) ||
    NodePath.dirname(file) !== dir ||
    !/^\d+-(before|after|closer)\.png$/.test(NodePath.basename(file))
  )
    return false;
  const info = await NodeFSP.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  // A retained transcript can refer to a worker picture since pruned by the tool.
  return info ? info.isFile() && info.nlink === 1 : true;
}

function handsAllowed(dir: string, command: string) {
  const [launcher, ...args] = words(command, true);
  if (launcher !== "hands") return false;
  const sessionAt = args.indexOf("--session");
  if (sessionAt < 0 || args.splice(sessionAt, 2)[1] !== dir) return false;
  // Only the boxed prompt is a worker tool; `hands shell` runs the same prompt unboxed.
  if (args.length === 1 && args[0] === "box") return true;
  workerInput(args);
  return true;
}

export async function auditWorker(paths: SessionPaths, transcript: string) {
  const lines = (await NodeFSP.readFile(transcript, "utf8")).split("\n");
  const findings: Array<{ line: number; tool: string; input: unknown }> = [];
  let checked = 0;
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error(`Malformed transcript JSON on line ${index + 1}`);
    }
    for (const call of calls(event)) {
      checked++;
      const name = String(call.name ?? "(unnamed)");
      const input = object(call.input);
      let allowed = false;
      if (name === "Bash" && typeof input?.command === "string") {
        try {
          allowed = handsAllowed(paths.dir, input.command);
        } catch {
          allowed = false;
        }
      } else if (
        (name === "Read" || name === "ViewImage") &&
        typeof input?.file_path === "string"
      ) {
        allowed = await pictureAllowed(paths.dir, input.file_path);
      } else if (name === "hands" && typeof input?.line === "string") {
        try {
          workerInput(words(input.line));
          allowed = true;
        } catch {
          allowed = false;
        }
      }
      if (!allowed) findings.push({ line: index + 1, tool: name, input: call.input });
    }
  }
  return { checked, findings };
}
