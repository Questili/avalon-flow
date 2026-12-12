// oxlint-disable effecttsgo/node-builtin-import -- builds isolated, disposable product trees.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { vitePlusCommand } from "../../check-changed-command.ts";
import { LIVE_T3, ROOT, gitHead, isInside } from "../../kin-verify/instance.ts";
import { brandState, type BrandProfile, type SimBrand } from "./state.ts";

export const BRAND_CACHE = NodePath.resolve(
  process.env.KIN_SIM_BRAND_CACHE ?? "/Volumes/Files & Device Backups/kin-work/brand-cache",
);
const marker = ".kin-sim-build.json";

export function brandCacheDirectory(override = process.env.KIN_SIM_BRAND_CACHE) {
  if (override === undefined) return BRAND_CACHE;
  if (!NodePath.isAbsolute(override)) throw new Error("KIN_SIM_BRAND_CACHE must be absolute");
  return NodePath.resolve(override);
}

export function digestBranding(directory: string) {
  const digest = NodeCrypto.createHash("sha256");
  function visit(relative: string) {
    for (const name of NodeFS.readdirSync(NodePath.join(directory, relative)).sort()) {
      const file = NodePath.join(relative, name);
      const abs = NodePath.join(directory, file);
      const stat = NodeFS.lstatSync(abs);
      if (stat.isDirectory()) visit(file);
      else if (stat.isFile()) {
        digest.update(JSON.stringify(file));
        digest.update(NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(abs)).digest());
      } else throw new Error("Only regular files can be used as simulator branding inputs");
    }
  }
  visit("");
  return digest.digest("hex");
}

function run(
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
  switches?: SimBrand["switches"],
) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("VITE_")),
  );
  Object.assign(env, switches);
  delete env.NODE_OPTIONS;
  delete env.T3CODE_BUILT_DEV;
  const child = NodeChildProcess.spawnSync(command, args, { cwd, env, stdio: ["ignore", 2, 2] });
  if (child.error) throw child.error;
  if (child.status !== 0)
    throw new Error(`Simulator brand build: ${command} exited ${child.status ?? child.signal}`);
}

function useBuiltWeb(root: string) {
  const manifest = NodePath.join(root, "apps/web/package.json");
  const pkg = JSON.parse(NodeFS.readFileSync(manifest, "utf8")) as {
    scripts: Record<string, string>;
  };
  // Keep verify-kin's servers and fixture gates; Vite previews the already verified build.
  pkg.scripts.dev = 'vp preview --port "$PORT" --strictPort --host localhost';
  NodeFS.writeFileSync(manifest, JSON.stringify(pkg, null, 2) + "\n");
}

export function brandCacheKey(brand: SimBrand) {
  return NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        3,
        brand.sourceCommit,
        brand.brandingDigest,
        brand.scopes,
        HostProcess.Platform.defaultValue(),
        HostProcess.Architecture.defaultValue(),
        process.version,
      ]),
    )
    .digest("hex");
}

export function sourceBrand(profile: BrandProfile, unbranded = false) {
  const commit = gitHead();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("Simulator needs a checked-out git commit");
  const digest = unbranded ? undefined : digestBranding(NodePath.join(ROOT, "branding"));
  return brandState(commit, profile, digest);
}

export function brandCopy(profile: BrandProfile, unbranded = false) {
  const brand = sourceBrand(profile, unbranded);
  if (unbranded) return { root: ROOT, brand };
  const key = brandCacheKey(brand);
  const cache = brandCacheDirectory();
  if (!NodeFS.existsSync(NodePath.dirname(cache)))
    throw new Error(`Simulator brand cache parent is unavailable: ${cache}`);
  const parent = NodeFS.realpathSync(NodePath.dirname(cache));
  const destination = NodeFS.existsSync(cache)
    ? NodeFS.realpathSync(cache)
    : NodePath.join(parent, NodePath.basename(cache));
  if (isInside(destination, ROOT) || isInside(destination, LIVE_T3))
    throw new Error("Simulator brand cache must stay outside the checkout and live T3 state");
  NodeFS.mkdirSync(cache, { recursive: true, mode: 0o700 });
  const resolvedCache = NodeFS.realpathSync(cache);
  const root = NodePath.join(resolvedCache, key);
  if (isInside(root, ROOT) || !isInside(root, resolvedCache))
    throw new Error("Simulator brand copy must stay in the external cache");
  if (NodeFS.existsSync(NodePath.join(root, marker))) return { root, brand };

  const dirtyBuildInputs = () =>
    NodeChildProcess.execFileSync(
      "git",
      [
        "status",
        "--porcelain",
        "--untracked-files=no",
        "--",
        "apps/",
        "packages/",
        "assets/",
        "scripts/kin-brand.ts",
        "scripts/lib/",
        "scripts/dev-runner.ts",
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        "patches/",
        "vite.config.ts",
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
  if (dirtyBuildInputs().trim())
    throw new Error("Commit product/build edits before building a simulator brand copy");
  if (
    NodeChildProcess.execFileSync(
      "git",
      ["ls-files", "--", ".env", ":(glob)**/.env", ":(glob)**/.env.local"],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    ).trim()
  )
    throw new Error("Refusing to copy tracked .env files into the simulator brand cache");
  const lock = `${root}.building`;
  const deadline = performance.now() + 10 * 60_000;
  let locked = false;
  while (!locked) {
    try {
      NodeFS.mkdirSync(lock, { mode: 0o700 });
      locked = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (NodeFS.existsSync(NodePath.join(root, marker))) return { root, brand };
      if (performance.now() >= deadline)
        throw new Error(`Timed out waiting for the simulator build lock: ${lock}`, {
          cause: error,
        });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
  let scratch: string | undefined;
  try {
    if (NodeFS.existsSync(NodePath.join(root, marker))) return { root, brand };
    NodeFS.writeFileSync(NodePath.join(lock, "pid"), String(process.pid));
    scratch = NodeFS.mkdtempSync(NodePath.join(resolvedCache, ".staging-"));
    const build = NodePath.join(scratch, "build");
    run(
      process.execPath,
      [
        "scripts/kin-brand.ts",
        "--target",
        build,
        ...brand.scopes.flatMap((scope) => (scope === "full" ? [] : ["--scope", scope])),
      ],
      ROOT,
    );
    if (brandCacheKey(sourceBrand(profile)) !== key || dirtyBuildInputs().trim())
      throw new Error("Simulator brand inputs changed during copy; retry");
    if (profile === "web") NodeFS.rmSync(NodePath.join(build, ".task-cache.json"), { force: true });
    run(...vitePlusCommand(["install", "--frozen-lockfile", "--prefer-offline"]), build);
    if (profile === "web") {
      run(...vitePlusCommand(["run", "--filter", "@t3tools/web", "build"]), build, brand.switches);
      run(process.execPath, ["scripts/kin-served-brand.ts", "apps/web/dist"], build);
      useBuiltWeb(build);
    }
    NodeFS.writeFileSync(
      NodePath.join(build, marker),
      JSON.stringify({
        sourceCommit: brand.sourceCommit,
        brandingDigest: brand.brandingDigest,
        scopes: brand.scopes,
      }),
    );
    try {
      NodeFS.renameSync(build, root);
    } catch (error) {
      if (!NodeFS.existsSync(NodePath.join(root, marker))) throw error;
    }
    return { root, brand };
  } finally {
    if (scratch) NodeFS.rmSync(scratch, { recursive: true, force: true });
    NodeFS.rmSync(lock, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const profile = process.argv[2] ?? "web";
  if (profile !== "web" && profile !== "desktop" && profile !== "phone")
    throw new Error("Expected web, desktop or phone");
  process.stdout.write(`${JSON.stringify(brandCopy(profile), null, 2)}\n`);
}
