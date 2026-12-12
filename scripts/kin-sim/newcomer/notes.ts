// oxlint-disable effecttsgo/node-builtin-import -- serialised by the session daemon alongside its journals.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { validate, type Args } from "./protocol.ts";

export async function editNotes(dir: string, args: Args) {
  validate({ command: "note", args });
  const file = NodePath.join(dir, "notes.md");
  const text = await NodeFSP.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const lines = text ? text.trimEnd().split("\n") : [];
  const [verb, value] = args;
  if (verb === "add") {
    if (lines.length >= 15) throw new Error("15 notes already saved. Choose one to drop first.");
    lines.push(String(value).trim());
  }
  if (verb === "drop") {
    if (Number(value) > lines.length) throw new Error("No note with that number");
    lines.splice(Number(value) - 1, 1);
  }
  if (verb !== "list")
    await NodeFSP.writeFile(file, lines.length ? lines.join("\n") + "\n" : "", { mode: 0o600 });
  return lines.length ? lines.map((line, index) => `${index + 1}. ${line}`) : ["No notes saved."];
}
