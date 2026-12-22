// oxlint-disable effecttsgo/node-builtin-import -- exercises the standalone tool with real files outside the workspace runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { runReview } from "./review-run.ts";

it("prunes only its oldest finished work and refuses to start on a full volume", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-review-test-"));
  const spool = NodePath.join(root, "spool");
  const work = NodePath.join(root, "work");
  NodeFS.mkdirSync(work);
  let free = 16n;
  const options = { spool, cwd: work, keep: 1, floor: 8n, freeBytes: () => free };
  const finished = ".review-finished";
  const mark = (path: string) => NodeFS.readFileSync(NodePath.join(path, "started"), "utf8");
  const command = [
    process.execPath,
    "-e",
    `require("node:fs").writeFileSync(require("node:path").join(process.env.TMPDIR, "started"), "yes");`,
  ];
  try {
    const first = runReview(command, options);
    expect(first.status).toBe(0);
    expect(mark(first.workDir)).toBe("yes");
    NodeFS.utimesSync(NodePath.join(first.workDir, finished), 1, 1);

    const second = runReview(command, options);
    const active = NodeFS.mkdtempSync(NodePath.join(spool, "review-"));
    const unrelated = NodePath.join(spool, "unrelated");
    NodeFS.mkdirSync(unrelated);
    // Even a matching name with a finished marker may not point outside the spool.
    const symlink = NodePath.join(spool, "review-abcdef");
    NodeFS.symlinkSync(unrelated, symlink, "dir");
    NodeFS.writeFileSync(NodePath.join(unrelated, finished), "");

    free = 0n;
    expect(() => runReview(command, options)).toThrow(/Review did not start.*free space/i);
    expect(NodeFS.existsSync(first.workDir)).toBe(false);
    expect(mark(second.workDir)).toBe("yes");
    expect(NodeFS.readdirSync(active)).toEqual([]);
    expect(NodeFS.existsSync(unrelated)).toBe(true);
    expect(NodeFS.lstatSync(symlink).isSymbolicLink()).toBe(true);
    expect(NodeFS.readdirSync(spool)).toHaveLength(5);

    expect(() => runReview(command, { ...options, spool: unrelated })).toThrow(
      /not a managed review spool/,
    );
    expect(NodeFS.existsSync(unrelated)).toBe(true);
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
