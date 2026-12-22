// oxlint-disable-next-line effecttsgo/node-builtin-import -- Runs before Electron or the runtime opens either folder.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- As above.
import * as NodePath from "node:path";

/**
 * The app was named Kin: its window's profile (where it stays signed in) and its settings were in
 * folders of that name. Moved once, before anything opens them; a folder already here is kept.
 */
export const adoptKinFolders = (appData: string, home: string) => {
  for (const [old, now] of [
    [NodePath.join(appData, "kin"), NodePath.join(appData, "avalon")],
    [NodePath.join(home, ".kin"), NodePath.join(home, ".avalon")],
  ] as const) {
    try {
      if (NodeFS.existsSync(old) && !NodeFS.existsSync(now)) NodeFS.renameSync(old, now);
    } catch {
      // The old app still runs, or the folder is locked: this one starts new, and asks for a join link.
    }
  }
};
