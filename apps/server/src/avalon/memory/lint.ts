import { folders } from "./Memory.ts";

const avalonOnlyRoots = [...folders, "journal", "INDEX.md"];

// Agent instruction files would be loaded by any agent that reads the folder; keep this in step
// with the providers' nested context-file names. User-configured names are out of reach.
const agentFiles = /^(claude|agents?|gemini|grok|crush|qwen|warp|skill)$/i;
const itemPath = new RegExp(`^(?:${folders.join("|")})/([a-zA-Z0-9][a-zA-Z0-9_-]{0,199})\\.md$`);
const journalPath = /^journal\/\d{4}\/(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\.md$/;

/** The shape check alone, for Avalon's writers. */
export const avalonShapeFailure = (path: string) => {
  const [root, ...rest] = path.split("/");
  if (!avalonOnlyRoots.includes(root ?? "")) return undefined;
  if (root === "INDEX.md") return rest.length ? "INDEX.md must be a file" : undefined;
  if (rest.some((segment) => segment.startsWith(".")))
    return "Hidden paths are not allowed in Avalon Flow's unowned folders";
  const item = itemPath.exec(path)?.[1];
  if (journalPath.test(path) || (item !== undefined && !agentFiles.test(item))) return undefined;
  return "Avalon Flow's unowned folders only hold item and journal files";
};
