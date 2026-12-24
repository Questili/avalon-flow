// oxlint-disable effecttsgo/node-builtin-import -- the shipped definitions are files beside this one.
import * as NodeFS from "node:fs";

/** A bundle has no files beside it, so the build (vite.config.ts) puts the texts here instead. */
export const bodyOf = (space: string): string =>
  NodeFS.readFileSync(new URL(`./${space}.yaml`, import.meta.url), "utf8");
