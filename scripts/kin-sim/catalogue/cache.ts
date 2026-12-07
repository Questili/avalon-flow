// @effect-diagnostics nodeBuiltinImport:off - content-hashed on-demand cache for the derived catalogue.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { renderOutput } from "./generate.ts";

const rootDir = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));
export const CATALOGUE_CACHE_DIR = NodePath.join(
  rootDir,
  "node_modules",
  ".cache",
  "kin-sim",
  "catalogue",
);

const INPUT_GLOBS = [
  "scripts/kin-sim/catalogue/**/*.ts",
  "apps/web/src/**/*.{ts,tsx}",
  "apps/mobile/src/features/chats/**/*.{ts,tsx}",
  "packages/client-runtime/src/kin/**/*.ts",
  "packages/contracts/src/kin*.ts",
] as const;

const CACHE_FILES = ["web-kin.json", "web-t3.json", "phone-kin.json", "aliases.json"] as const;

let memoizedHash: string | undefined;

function inputHash(root: string): string {
  const hash = NodeCrypto.createHash("sha256");
  const files = new Set<string>();
  for (const pattern of INPUT_GLOBS) {
    for (const file of NodeFS.globSync(pattern, { cwd: root })) {
      if (file.includes(".test.")) continue;
      files.add(file);
    }
  }
  for (const file of [...files].sort()) {
    hash.update(file);
    hash.update("\0");
    hash.update(NodeFS.readFileSync(NodePath.join(root, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function cacheMatches(dir: string, hash: string): boolean {
  try {
    const meta = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "meta.json"), "utf8")) as {
      readonly hash?: unknown;
    };
    if (meta.hash !== hash) return false;
    return CACHE_FILES.every((name) => NodeFS.existsSync(NodePath.join(dir, name)));
  } catch {
    return false;
  }
}

function writeAtomic(target: string, contents: string) {
  const tmp = `${target}.${process.pid}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  NodeFS.writeFileSync(tmp, contents);
  NodeFS.renameSync(tmp, target);
}

/**
 * Ensures the derived catalogue JSON files exist in the ignored cache folder and match the current
 * content hash of their source inputs. Rebuilds on demand when missing or stale.
 */
export function ensureCatalogueCache(
  options: { readonly root?: string; readonly dir?: string; readonly force?: boolean } = {},
): string {
  const root = options.root ?? rootDir;
  const dir = options.dir ?? CATALOGUE_CACHE_DIR;
  const isDefault = root === rootDir && dir === CATALOGUE_CACHE_DIR;
  if (isDefault && !options.force && memoizedHash !== undefined && cacheMatches(dir, memoizedHash))
    return dir;

  const hash = inputHash(root);
  if (!options.force && cacheMatches(dir, hash)) {
    if (isDefault) memoizedHash = hash;
    return dir;
  }

  NodeFS.mkdirSync(dir, { recursive: true });
  const output = renderOutput(root, NodePath);
  for (const [name, contents] of Object.entries(output.files)) {
    writeAtomic(NodePath.join(dir, name), contents);
  }
  writeAtomic(NodePath.join(dir, "meta.json"), `${JSON.stringify({ hash }, null, 2)}\n`);
  if (isDefault) memoizedHash = hash;
  return dir;
}
