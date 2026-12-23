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

/** Changes when any file that decides, reads, stores or checks a Space changes. */
export const engineFingerprint = (engineDir: string): string => {
  const hash = NodeCrypto.createHash("sha256");
  for (const path of sourcesIn(engineDir).toSorted()) {
    hash.update(`${path}\0`);
    hash.update(NodeFS.readFileSync(NodePath.join(engineDir, path)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
};
