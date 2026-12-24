// oxlint-disable effecttsgo/node-builtin-import -- the build reads the engine's source from disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const NOT_ENGINE = new Set(["fixtures", "starters", "compare", "build", "service"]);
const NOT_ENGINE_FILES = new Set(["plants.ts", "plants-new.ts", "faults.ts", "safe.ts"]);

const sourcesIn = (dir: string, at = ""): Array<string> =>
  NodeFS.readdirSync(NodePath.join(dir, at), { withFileTypes: true }).flatMap((entry) => {
    const path = at === "" ? entry.name : `${at}/${entry.name}`;
    if (entry.isDirectory()) return NOT_ENGINE.has(path) ? [] : sourcesIn(dir, path);
    const isSource = path.endsWith(".ts") && !path.endsWith(".test.ts");
    return isSource && !NOT_ENGINE_FILES.has(path) ? [path] : [];
  });

/** What a search is run from, and what says that two of them ask the same. */
const SEARCH = [
  "checker/search.ts",
  "checker/behaviour.ts",
  "checker/touched.ts",
  "checker/read.ts",
];
const IMPORTS = /^(?:import|export)\s+(?!type\b)[^;]*?from\s+"(\.[^"]+)"/gm;
/** Those files and every one of ours they run, wherever it is. */
const searchedWith = (dir: string): ReadonlyArray<string> => {
  const found = new Set(SEARCH);
  // A set grows while it is read.
  for (const path of found) {
    const text = NodeFS.readFileSync(NodePath.join(dir, path), "utf8");
    for (const [, from] of text.matchAll(IMPORTS))
      found.add(NodePath.posix.join(NodePath.posix.dirname(path), from!));
  }
  return [...found];
};

/**
 * Two parts. The first changes when any file that decides, reads, stores or checks a Space does, the
 * second only when the answer of a search could: the passes that ship hold for that one.
 */
export const engineFingerprint = (engineDir: string): string =>
  `${hashOf(engineDir, sourcesIn(engineDir))}-${hashOf(engineDir, searchedWith(engineDir))}`;
const hashOf = (engineDir: string, paths: ReadonlyArray<string>): string => {
  const hash = NodeCrypto.createHash("sha256");
  for (const path of paths.toSorted()) {
    hash.update(`${path}\0`);
    hash.update(NodeFS.readFileSync(NodePath.join(engineDir, path)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
};
