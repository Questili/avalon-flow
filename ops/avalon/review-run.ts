// oxlint-disable effecttsgo/global-console, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const managed = ".review-spool-v1";
const finished = ".review-finished";
const jobPrefix = "review-";
const gib = 1024n ** 3n;
const within = (parent: string, path: string) => {
  const relative = NodePath.relative(parent, path);
  return (
    relative === "" ||
    (!NodePath.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(".." + NodePath.sep))
  );
};

function openSpool(path: string): string {
  try {
    NodeFS.mkdirSync(path, { mode: 0o700 });
    NodeFS.writeFileSync(NodePath.join(path, managed), "", { flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
  }
  const info = NodeFS.lstatSync(path);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    !NodeFS.lstatSync(NodePath.join(path, managed), { throwIfNoEntry: false })?.isFile()
  ) {
    throw new Error(
      `Review did not start: ${path} is not a managed review spool. Choose a new private directory.`,
    );
  }
  return NodeFS.realpathSync(path);
}

function pruneFinished(spool: string, cwd: string, keep: number): void {
  const jobs = NodeFS.readdirSync(spool, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || !/^review-[a-zA-Z0-9]{6}$/.test(entry.name)) return [];
    const path = NodePath.join(spool, entry.name);
    if (within(path, cwd)) return [];
    const marker = NodeFS.lstatSync(NodePath.join(path, finished), { throwIfNoEntry: false });
    return marker?.isFile() ? [{ path, time: marker.mtimeMs }] : [];
  });
  jobs.sort((a, b) => b.time - a.time || a.path.localeCompare(b.path));
  for (const job of jobs.slice(keep)) NodeFS.rmSync(job.path, { recursive: true, force: true });
}

function volumeFreeBytes(path: string): bigint {
  const { bavail, bsize } = NodeFS.statfsSync(path, { bigint: true });
  return bavail * bsize;
}

export function runReview(
  [command, ...args]: readonly string[],
  options: {
    spool: string;
    cwd: string;
    keep: number;
    floor: bigint;
    freeBytes?: (path: string) => bigint;
  },
) {
  if (!command || !Number.isSafeInteger(options.keep) || options.keep < 0 || options.floor <= 0n)
    throw new Error(
      "Review did not start: provide a command, positive free-space floor and nonnegative retention.",
    );
  const cwd = NodeFS.realpathSync(options.cwd);
  const spool = openSpool(NodePath.resolve(options.spool));
  pruneFinished(spool, cwd, options.keep);
  const freeBytes = options.freeBytes ?? volumeFreeBytes;
  for (const path of [spool, cwd]) {
    const free = freeBytes(path);
    if (free < options.floor) {
      const mb = (bytes: bigint) => (bytes / 1024n ** 2n).toString();
      throw new Error(
        `Review did not start: not enough free space on ${path} after cleanup (${mb(free)} MiB available; ${mb(options.floor)} MiB required).`,
      );
    }
  }

  const workDir = NodeFS.mkdtempSync(NodePath.join(spool, jobPrefix));
  try {
    const result = NodeChildProcess.spawnSync(command, args, {
      cwd,
      env: { ...process.env, TMPDIR: workDir, AVALON_REVIEW_WORK_DIR: workDir },
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    return { status: result.status ?? 1, workDir };
  } finally {
    NodeFS.writeFileSync(NodePath.join(workDir, finished), "", { flag: "wx" });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help") {
    console.log(
      [
        "Usage: node ops/avalon/review-run.ts -- <review command> [args...]",
        "Runs from the current checkout with TMPDIR and AVALON_REVIEW_WORK_DIR set to a private review folder.",
        "AVALON_REVIEW_SPOOL selects the parent (default: avalon-flow-reviews under the system temp folder).",
        "AVALON_REVIEW_KEEP keeps the newest finished folders (default: 3). In-progress folders are never pruned.",
        "AVALON_REVIEW_MIN_FREE_GIB sets the free space required on both volumes after cleanup (default: 12).",
      ].join("\n"),
    );
    process.exit(args.length === 0 ? 1 : 0);
  }
  try {
    process.exitCode = runReview(args[0] === "--" ? args.slice(1) : args, {
      spool:
        process.env.AVALON_REVIEW_SPOOL ?? NodePath.join(NodeOS.tmpdir(), "avalon-flow-reviews"),
      cwd: process.cwd(),
      keep: Number(process.env.AVALON_REVIEW_KEEP ?? "3"),
      floor: BigInt(process.env.AVALON_REVIEW_MIN_FREE_GIB ?? "12") * gib,
    }).status;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Review could not start.");
    process.exitCode = 1;
  }
}
