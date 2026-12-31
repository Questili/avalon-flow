// oxlint-disable effecttsgo/node-builtin-import -- the packer calls these with file paths before any runtime exists.
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { engineFingerprint } from "./checker/fingerprint.ts";
import { PROMISES } from "./promises/builtIn.ts";
import { bodyOf } from "./starters/bodies.ts";
import { BEFORE, STARTERS } from "./starters/starters.ts";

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
        const bodies = Object.fromEntries(
          [...STARTERS, ...BEFORE, PROMISES].map((one) => [one, bodyOf(one)]),
        );
        const packed = NodeZlib.brotliCompressSync(JSON.stringify(bodies)).toString("base64");
        return [
          `import { brotliDecompressSync } from "node:zlib";`,
          `const packed = () => brotliDecompressSync(Buffer.from("${packed}", "base64"));`,
          `let bodies;`,
          `export const bodyOf = (space) => (bodies ??= JSON.parse(packed().toString("utf8")))[space];`,
        ].join("\n");
      },
      // Left out, only a company's move or its first Space would find out.
      buildEnd() {
        if (input.needsStarters && !isInlined)
          throw new Error("The starter Spaces aren't in the bundle: starters/bodies.ts moved.");
      },
    },
  ];
};
