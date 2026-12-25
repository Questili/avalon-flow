// oxlint-disable effecttsgo/node-builtin-import -- Vitest loads this from its config, outside any Effect runtime.
import * as NodeChildProcess from "node:child_process";

const MOVE_TEST = "src/avalon/spaceEngine/movein/movein.test.ts";
/** What the move reads or is checked against. A migration counts: the move names every table there is. */
const MOVE_PATHS = [
  "src/avalon/spaceEngine/movein",
  "src/avalon/spaceEngine/compare",
  "src/avalon/spaceEngine/starters",
  "src/avalon/persistence",
  "src/testUtils",
];

/**
 * The one-time move into Spaces takes nine minutes to test, twice as long as any CI job without it.
 * A pull request that changes nothing it reads leaves it out; `main` always runs it. In doubt, it runs.
 */
export function leavesOutTheMove(root: string): (file: string) => boolean {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") return () => false;
  // CI checks out the merge commit, so its first parent is the base.
  const diff = NodeChildProcess.spawnSync(
    "git",
    ["diff", "--quiet", "HEAD^1", "HEAD", "--", ...MOVE_PATHS],
    { cwd: root },
  );
  return diff.status === 0 ? (file) => file === MOVE_TEST : () => false;
}
