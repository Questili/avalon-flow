// oxlint-disable effecttsgo/node-builtin-import -- a pure path check that T3 core calls without a Path service.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodePath from "node:path";

/** Whether `root` is inside Avalon's state (`<stateDir>/kin`): an agent's memory and notes. */
export const isAvalonWorkspace = (stateDir: string, root: string) => {
  const relative = NodePath.relative(
    NodePath.join(stateDir, STORED_ID.folder),
    NodePath.resolve(root),
  );
  return relative !== "" && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};
