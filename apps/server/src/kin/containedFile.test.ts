// @effect-diagnostics nodeBuiltinImport:off -- tests plant symlinks and inject swaps at the open boundary.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

import { readContainedFile } from "./containedFile.ts";

const tempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-contained-"))),
  (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

describe("readContainedFile", () => {
  it.effect.skipIf(!symlinksSupported)(
    "refuses symlinked files, symlinked parent folders, traversal, denied roots, and hard links while allowing normal nested files",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const outside = NodePath.join(root, "outside");
        const denied = NodePath.join(allowed, "state");
        NodeFS.mkdirSync(NodePath.join(allowed, "nested", "deep"), { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.mkdirSync(denied, { recursive: true });

        const outsideSecret = NodePath.join(outside, "secret.json");
        NodeFS.writeFileSync(outsideSecret, '{"secret":"outside"}');
        const deniedSecret = NodePath.join(denied, "settings.json");
        NodeFS.writeFileSync(deniedSecret, '{"secret":"state"}');
        const normalFile = NodePath.join(allowed, "nested", "deep", "report.json");
        NodeFS.writeFileSync(normalFile, '{"ok":true}');

        // (a) symlinked final file -> refused
        const fileLink = NodePath.join(allowed, "link.json");
        NodeFS.symlinkSync(outsideSecret, fileLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() => readContainedFile(fileLink, { allowedRoots: [allowed] })),
          { _tag: "refused", code: "symlink" },
        );

        // (b) symlinked parent folder -> refused
        const dirLink = NodePath.join(allowed, "out-link");
        NodeFS.symlinkSync(outside, dirLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(NodePath.join(dirLink, "secret.json"), { allowedRoots: [allowed] }),
          ),
          { _tag: "refused", code: "symlink" },
        );

        // (c) `..` traversal -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(`${allowed}/../outside/secret.json`, {
              allowedRoots: [allowed],
            }),
          ),
          { _tag: "refused", code: "traversal" },
        );
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(`${allowed}/nested/../nested/deep/report.json`, {
              allowedRoots: [allowed],
            }),
          ),
          { _tag: "refused", code: "traversal" },
        );

        // Outside root directly -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(outsideSecret, { allowedRoots: [allowed] }),
          ),
          { _tag: "refused", code: "outside_root" },
        );

        // Denied root nested inside allowed root -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(deniedSecret, {
              allowedRoots: [allowed],
              deniedRoots: [denied],
            }),
          ),
          { _tag: "refused", code: "outside_root" },
        );

        // Hard link -> refused
        const hardLink = NodePath.join(allowed, "hard.json");
        NodeFS.linkSync(outsideSecret, hardLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() => readContainedFile(hardLink, { allowedRoots: [allowed] })),
          { _tag: "refused", code: "hard_link" },
        );

        // (d) normal file inside allowed folder -> works
        const ok = yield* Effect.promise(() =>
          readContainedFile(normalFile, { allowedRoots: [allowed], deniedRoots: [denied] }),
        );
        assert.strictEqual(ok._tag, "ok");
        if (ok._tag === "ok") {
          assert.strictEqual(Buffer.from(ok.bytes).toString("utf8"), '{"ok":true}');
          assert.strictEqual(ok.realPath, NodeFS.realpathSync(normalFile));
        }

        // Size cap -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(normalFile, { allowedRoots: [allowed], maxBytes: 4 }),
          ),
          { _tag: "refused", code: "too_large" },
        );
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a parent directory swapped to a symlink between directory open and file open",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const sub = NodePath.join(allowed, "sub");
        const outside = NodePath.join(root, "outside");
        NodeFS.mkdirSync(sub, { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(sub, "data.txt"), "safe-inside");
        NodeFS.writeFileSync(NodePath.join(outside, "data.txt"), "leaked-outside");
        const realSub = NodeFS.realpathSync(sub);

        let swapped = false;
        const realOpen = NodeFS.promises.open.bind(NodeFS.promises);
        using _open = vi
          .spyOn(NodeFS.promises, "open")
          .mockImplementation(async (target: NodeFS.PathLike, flags?: string | number) => {
            const handle = await realOpen(target, flags);
            if (!swapped && String(target) === realSub) {
              swapped = true;
              NodeFS.renameSync(sub, `${sub}-old`);
              NodeFS.symlinkSync(outside, sub);
            }
            return handle;
          });

        const result = yield* Effect.promise(() =>
          readContainedFile(NodePath.join(sub, "data.txt"), { allowedRoots: [allowed] }),
        );
        assert.isTrue(swapped);
        // Linux reads safely through the open directory fd; elsewhere the post-check refuses it.
        if (result._tag === "ok") {
          assert.strictEqual(Buffer.from(result.bytes).toString("utf8"), "safe-inside");
        } else {
          assert.include(["changed", "symlink"], result.code);
        }
      }).pipe(Effect.scoped),
  );
});
