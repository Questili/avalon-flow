// oxlint-disable effecttsgo/node-builtin-import -- legacy one-shot git object reader uses child_process, crypto, and O_NOFOLLOW descriptors directly.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";

const HARDENED_GIT_ENV: NodeJS.ProcessEnv = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_ASKPASS: "",
};

const COMMIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const { O_RDONLY, O_NOFOLLOW } = NodeFS.constants;

export class LegacyGitImportError extends Schema.TaggedError<LegacyGitImportError>()(
  "LegacyGitImportError",
  {
    operation: Schema.String,
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const isLegacyGitImportError = Schema.is(LegacyGitImportError);

const execGit = (
  cwd: string,
  args: ReadonlyArray<string>,
  stdin?: string,
): Effect.Effect<{ readonly stdout: Buffer; readonly exitCode: number }, LegacyGitImportError> =>
  Effect.callback((resume) => {
    const child = NodeChildProcess.spawn("git", [...args], {
      cwd,
      env: { ...process.env, ...HARDENED_GIT_ENV },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdoutChunks: Array<Buffer> = [];
    const stderrChunks: Array<Buffer> = [];
    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    child.on("error", (cause) =>
      resume(
        Effect.fail(
          new LegacyGitImportError({
            operation: args[0] ?? "git",
            reason: "Failed to spawn git during legacy memory import",
            cause,
          }),
        ),
      ),
    );
    child.on("close", (code) => {
      resume(
        Effect.succeed({
          stdout: Buffer.concat(stdoutChunks),
          exitCode: code ?? 1,
        }),
      );
    });
    if (stdin !== undefined) {
      child.stdin.end(stdin, "utf8");
    } else {
      child.stdin.end();
    }
    return Effect.sync(() => {
      child.kill("SIGTERM");
    });
  });

/** Runs hardened git against a private bare temp git-dir pointing at `repoDir/.git` objects & refs. */
const runHardenedGit = Effect.fn("LegacyGitImport.runHardenedGit")(function* (
  repoDir: string,
  args: ReadonlyArray<string>,
  stdin?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const bareDir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-legacy-git-" });
      const gitDir = NodePath.join(repoDir, ".git");
      const configText = yield* fs
        .readFileString(NodePath.join(gitDir, "config"))
        .pipe(Effect.orElseSucceed(() => ""));
      const sha256 = /objectformat\s*=\s*sha256/i.test(configText);
      yield* fs.writeFileString(
        NodePath.join(bareDir, "config"),
        sha256
          ? "[core]\nrepositoryformatversion = 1\nbare = true\n[extensions]\nobjectformat = sha256\n"
          : "[core]\nrepositoryformatversion = 0\nbare = true\n",
      );
      yield* fs.symlink(NodePath.join(gitDir, "objects"), NodePath.join(bareDir, "objects"));
      yield* fs.symlink(NodePath.join(gitDir, "refs"), NodePath.join(bareDir, "refs"));
      for (const name of ["HEAD", "packed-refs"]) {
        const src = NodePath.join(gitDir, name);
        if (yield* fs.exists(src).pipe(Effect.orElseSucceed(() => false))) {
          yield* fs.copyFile(src, NodePath.join(bareDir, name));
        }
      }
      return yield* execGit(
        repoDir,
        [
          "--no-replace-objects",
          `--git-dir=${bareDir}`,
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.attributesFile=/dev/null",
          "-c",
          "protocol.file.allow=user",
          ...args,
        ],
        stdin,
      );
    }).pipe(
      Effect.mapError((cause) =>
        isLegacyGitImportError(cause)
          ? cause
          : new LegacyGitImportError({
              operation: args[0] ?? "git",
              reason: "Hardened git directory setup failed",
              cause,
            }),
      ),
    ),
  );
});

const isImportablePath = (rel: string): boolean =>
  rel === "MEMORY.md" || rel === "RULES.md" || ScopedMarkdownMemory.isAllowedMemoryPath(rel);

/**
 * Discovers the `main` commit and all `kin/shadow/*` branch commits from a legacy git checkout
 * (even when created with `git clone --no-checkout` and an empty working tree).
 */
export const discoverLegacyGitBranches = Effect.fn("LegacyGitImport.discoverBranches")(function* (
  repoDir: string,
  mainBranch: string,
  anchoredHeads: ReadonlyMap<string, string>,
) {
  const branches = new Map<string, string>();

  for (const ref of new Set([`refs/heads/${mainBranch}`, "refs/heads/main"])) {
    const res = yield* runHardenedGit(repoDir, ["rev-parse", "--verify", "--quiet", ref]);
    const sha = res.stdout.toString("utf8").trim();
    if (res.exitCode === 0 && COMMIT_SHA.test(sha)) {
      branches.set(mainBranch, sha);
      break;
    }
  }

  const refList = yield* runHardenedGit(repoDir, [
    "for-each-ref",
    "--format=%(refname)%00%(objectname)",
    "refs/heads/kin/shadow/",
  ]);
  if (refList.exitCode !== 0) {
    return yield* new LegacyGitImportError({
      operation: "for-each-ref",
      reason: "Cannot enumerate legacy memory branches",
    });
  }
  for (const line of refList.stdout.toString("utf8").split("\n")) {
    if (line === "") continue;
    const sep = line.indexOf("\0");
    if (sep < 0) continue;
    const refName = line.slice(0, sep);
    const oid = line.slice(sep + 1).trim();
    if (!refName.startsWith("refs/heads/kin/shadow/") || !COMMIT_SHA.test(oid)) continue;
    const branch = refName.slice("refs/heads/".length);
    branches.set(branch, oid);
  }

  // A stale ref is not a substitute for an unreadable committed head. The caller retires the checkout.
  for (const [branch, sha] of anchoredHeads) {
    if (branch !== mainBranch && !branch.startsWith("kin/shadow/")) continue;
    if (!COMMIT_SHA.test(sha)) {
      return yield* new LegacyGitImportError({
        operation: "discoverBranches",
        reason: `Invalid anchor for ${branch}`,
      });
    }
    branches.set(branch, sha);
  }
  if (!branches.has(mainBranch)) {
    return yield* new LegacyGitImportError({
      operation: "discoverBranches",
      reason: "Cannot resolve the legacy company memory head",
    });
  }
  return branches;
});

const readTree = Effect.fn("LegacyGitImport.readTree")(function* (
  repoDir: string,
  commitSha: string,
) {
  const treeRes = yield* runHardenedGit(repoDir, ["ls-tree", "-r", "-z", commitSha]);
  if (treeRes.exitCode !== 0) {
    return yield* new LegacyGitImportError({
      operation: "ls-tree",
      reason: `Failed to read tree for commit ${commitSha}`,
    });
  }

  const entries = new Map<string, string>();
  const raw = treeRes.stdout.toString("utf8");
  for (const record of raw.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const meta = record.slice(0, tab).split(" ");
    const rel = record.slice(tab + 1);
    const mode = meta[0];
    const type = meta[1];
    const sha = meta[2];
    if (type !== "blob" || (mode !== "100644" && mode !== "100755")) continue;
    if (sha === undefined || !COMMIT_SHA.test(sha)) continue;
    if (!isImportablePath(rel)) continue;
    entries.set(rel, sha);
  }

  return entries;
});

export const readLegacyGitCommitFiles = Effect.fn("LegacyGitImport.readCommitFiles")(function* (
  repoDir: string,
  commitSha: string,
  maxBytes: number,
  companyHead?: string,
) {
  const tree = yield* readTree(repoDir, commitSha);
  if (companyHead !== undefined) {
    // Shadow scopes overlay the current company tree. Inherited blobs must follow future edits.
    const base = yield* runHardenedGit(repoDir, ["merge-base", companyHead, commitSha]);
    const sha = base.stdout.toString("utf8").trim();
    if (base.exitCode === 0 && COMMIT_SHA.test(sha)) {
      const inherited = yield* readTree(repoDir, sha);
      for (const [path, blob] of inherited) if (tree.get(path) === blob) tree.delete(path);
    } else if (base.exitCode !== 1) {
      return yield* new LegacyGitImportError({
        operation: "merge-base",
        reason: "Cannot resolve legacy shadow ancestry",
      });
    }
  }
  const entries = [...tree].map(([path, sha]) => ({ path, sha }));
  const files = new Map<string, string>();
  if (entries.length === 0) return files;

  const stdin = `${entries.map((entry) => entry.sha).join("\n")}\n`;
  const batchRes = yield* runHardenedGit(repoDir, ["cat-file", "--batch"], stdin);
  if (batchRes.exitCode !== 0) {
    return yield* new LegacyGitImportError({
      operation: "cat-file",
      reason: `Failed to read blobs for commit ${commitSha}`,
    });
  }

  const buf = batchRes.stdout;
  let offset = 0;
  for (const entry of entries) {
    const nl = buf.indexOf(10, offset);
    if (nl < 0) {
      return yield* new LegacyGitImportError({
        operation: "cat-file",
        reason: "Truncated cat-file --batch header",
      });
    }
    const header = buf.subarray(offset, nl).toString("ascii");
    const match = /^([a-f0-9]+) blob (\d+)$/.exec(header);
    if (match === null || match[1] !== entry.sha) {
      return yield* new LegacyGitImportError({
        operation: "cat-file",
        reason: `Unexpected cat-file --batch header for ${entry.path}`,
      });
    }
    const length = Number(match[2]);
    offset = nl + 1;
    const body = buf.subarray(offset, offset + length);
    if (body.length !== length || buf[offset + length] !== 10) {
      return yield* new LegacyGitImportError({
        operation: "cat-file",
        reason: `Truncated blob payload for ${entry.path}`,
      });
    }
    const actualHash = NodeCrypto.createHash(entry.sha.length === 40 ? "sha1" : "sha256")
      .update(`blob ${length}\0`)
      .update(body)
      .digest("hex");
    if (actualHash !== entry.sha) {
      return yield* new LegacyGitImportError({
        operation: "cat-file",
        reason: `Blob hash mismatch for ${entry.path}`,
      });
    }
    offset += length + 1;
    if (length > maxBytes)
      return yield* new LegacyGitImportError({
        operation: "cat-file",
        reason: `Legacy memory file exceeds the import limit: ${entry.path}`,
      });
    files.set(entry.path, body.toString("utf8"));
  }

  return files;
});

/**
 * Fallback reader when a legacy directory has no `.git` folder: reads only regular non-symlink
 * files via `O_NOFOLLOW` with a strict `maxBytes` cap.
 */
export const readLegacyPlainDirectoryFiles = Effect.fn("LegacyGitImport.readPlainDirectory")(
  function* (rootDir: string, maxBytes: number) {
    const fs = yield* FileSystem.FileSystem;
    const files = new Map<string, string>();

    const walk: (dir: string, prefix: string) => Effect.Effect<void, LegacyGitImportError> =
      Effect.fn("LegacyGitImport.walk")(function* (dir: string, prefix: string) {
        const entries = yield* fs.readDirectory(dir).pipe(
          Effect.mapError(
            (cause) =>
              new LegacyGitImportError({
                operation: "readDirectory",
                reason: `Failed to read legacy directory ${dir}`,
                cause,
              }),
          ),
        );
        for (const name of entries.toSorted()) {
          if (name === ".git" || name.startsWith(".")) continue;
          const full = NodePath.join(dir, name);
          const stat = yield* fs.lstat(full).pipe(
            Effect.mapError(
              (cause) =>
                new LegacyGitImportError({
                  operation: "lstat",
                  reason: `Cannot inspect legacy file ${name}`,
                  cause,
                }),
            ),
          );
          if (stat.type === "SymbolicLink") continue;
          const rel = prefix === "" ? name : `${prefix}/${name}`;
          if (stat.type === "Directory") {
            yield* walk(full, rel);
            continue;
          }
          if (stat.type !== "File" || !isImportablePath(rel)) continue;
          const content = yield* Effect.tryPromise({
            try: async () => {
              const handle = await NodeFS.promises.open(full, O_RDONLY | O_NOFOLLOW);
              try {
                const fstat = await handle.stat();
                if (!fstat.isFile() || fstat.size > maxBytes)
                  throw new Error("Invalid or oversized legacy memory file");
                const buf = Buffer.alloc(fstat.size);
                let read = 0;
                while (read < fstat.size) {
                  const res = await handle.read(buf, read, fstat.size - read, read);
                  if (res.bytesRead === 0) throw new Error("Short legacy memory read");
                  read += res.bytesRead;
                }
                return buf.subarray(0, read).toString("utf8");
              } finally {
                await handle.close().catch(() => undefined);
              }
            },
            catch: (cause) =>
              new LegacyGitImportError({
                operation: "readFile",
                reason: `Failed to read legacy file ${rel}`,
                cause,
              }),
          });
          files.set(rel, content);
        }
      });

    yield* walk(rootDir, "");
    return files;
  },
);
