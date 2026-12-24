// oxlint-disable effecttsgo/node-builtin-import -- the packer calls these with file paths before any runtime exists.
import * as NodePath from "node:path";

import { engineFingerprint } from "./checker/fingerprint.ts";
import { bodyOf } from "./starters/bodies.ts";
import { STARTERS } from "./starters/starters.ts";

const here = (file: string) => NodePath.join(import.meta.dirname, file);

/** What a bundle can't read from files beside it is put in while it is built (`vite.config.ts`). */
export const spaceEnginePlugins = (input: { readonly needsStarters: boolean }) => {
  let isInlined = false;
  return [
    {
      name: "avalon:space-engine-id",
      load(id: string) {
        if (NodePath.resolve(id) !== here("checker/engineId.ts")) return;
        return `export const ENGINE_ID = ${JSON.stringify(engineFingerprint(import.meta.dirname))};`;
      },
    },
    {
      name: "avalon:starter-spaces",
      load(id: string) {
        if (NodePath.resolve(id) !== here("starters/bodies.ts")) return;
        isInlined = true;
        const bodies = Object.fromEntries(STARTERS.map((space) => [space, bodyOf(space)]));
        return `const BODIES = ${JSON.stringify(bodies)};\nexport const bodyOf = (space) => BODIES[space];`;
      },
      // Left out, only a company's move or its first Space would find out.
      buildEnd() {
        if (input.needsStarters && !isInlined)
          throw new Error("The starter Spaces aren't in the bundle: starters/bodies.ts moved.");
      },
    },
  ];
};
