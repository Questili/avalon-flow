// oxlint-disable effecttsgo/node-builtin-import -- the race and link checks read and plant files directly.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  antigravitySeatProfile,
  forgetAntigravitySignIn,
  shareAntigravitySignIn,
} from "./antigravitySeatProfile.ts";

const windowsHost = HostProcess.Platform.defaultValue() === "win32";
const TOKEN = "antigravity-acp/antigravity-oauth-token";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-ag-seat-" });
  const profile = NodePath.join(root, "profile");
  const seat = antigravitySeatProfile(profile);
  for (const directory of [profile, seat])
    yield* Effect.promise(() =>
      NodeFSP.mkdir(NodePath.join(directory, "antigravity-acp"), { recursive: true }),
    );
  const plant = (text: string, mode = 0o600) =>
    Effect.promise(async () => {
      const file = NodePath.join(profile, TOKEN);
      await NodeFSP.writeFile(file, text);
      await NodeFSP.chmod(file, mode);
    });
  return { root, profile, seat, plant, copy: NodePath.join(seat, TOKEN) };
});

it.layer(NodeServices.layer)("a company seat's Antigravity sign-in copy", (it) => {
  it.effect.skipIf(windowsHost)(
    "two seats launching at once never leave a half-written sign-in: the copy is replaced whole, never rewritten",
    () =>
      Effect.gen(function* () {
        const { plant, profile, copy } = yield* fixture;
        yield* plant("first sign-in");
        yield* shareAntigravitySignIn(profile);
        // A seat whose agy opened the old copy holds this file: it must never change under it.
        const held = `${copy}.held`;
        yield* Effect.promise(() => NodeFSP.link(copy, held));
        const signIn = JSON.stringify({ token: "s".repeat(256 * 1024) });
        yield* plant(signIn);
        yield* Effect.all([shareAntigravitySignIn(profile), shareAntigravitySignIn(profile)], {
          concurrency: 2,
        });
        assert.strictEqual(
          yield* Effect.promise(() => NodeFSP.readFile(held, "utf8")),
          "first sign-in",
        );
        assert.strictEqual(yield* Effect.promise(() => NodeFSP.readFile(copy, "utf8")), signIn);
        const left = yield* Effect.promise(() =>
          NodeFSP.readdir(NodePath.dirname(copy)).then((names) =>
            names.filter((name) => name.endsWith(".tmp")),
          ),
        );
        assert.deepStrictEqual(left, []);
      }),
  );

  it.effect.skipIf(windowsHost)(
    "refuses a link where the copy goes, or as the instance's sign-in, and writes through neither",
    () =>
      Effect.gen(function* () {
        const { root, plant, profile, copy } = yield* fixture;
        const elsewhere = NodePath.join(root, "elsewhere");
        yield* Effect.promise(() => NodeFSP.writeFile(elsewhere, "not a sign-in"));
        yield* plant("signed-in");
        yield* Effect.promise(() => NodeFSP.symlink(elsewhere, copy));
        assert.isTrue((yield* Effect.exit(shareAntigravitySignIn(profile)))._tag === "Failure");
        assert.strictEqual(
          yield* Effect.promise(() => NodeFSP.readFile(elsewhere, "utf8")),
          "not a sign-in",
        );

        yield* Effect.promise(() => NodeFSP.rm(copy));
        const source = NodePath.join(profile, TOKEN);
        yield* Effect.promise(() => NodeFSP.rm(source));
        yield* Effect.promise(() => NodeFSP.symlink(elsewhere, source));
        assert.isTrue((yield* Effect.exit(shareAntigravitySignIn(profile)))._tag === "Failure");
        assert.isFalse(
          yield* Effect.promise(() =>
            NodeFSP.access(copy).then(
              () => true,
              () => false,
            ),
          ),
        );
      }),
  );

  it.effect.skipIf(windowsHost)("the copy is never more readable than the instance's sign-in", () =>
    Effect.gen(function* () {
      const { plant, profile, copy } = yield* fixture;
      const modeOf = Effect.promise(async () => (await NodeFSP.stat(copy)).mode & 0o777);
      // A copy left readable by others is narrowed, not kept.
      yield* Effect.promise(() => NodeFSP.writeFile(copy, "old"));
      yield* Effect.promise(() => NodeFSP.chmod(copy, 0o644));
      yield* plant("signed-in", 0o600);
      yield* shareAntigravitySignIn(profile);
      assert.strictEqual(yield* modeOf, 0o600);
      yield* plant("read-only sign-in", 0o400);
      yield* shareAntigravitySignIn(profile);
      assert.strictEqual(yield* modeOf, 0o400);
      assert.strictEqual(
        yield* Effect.promise(() => NodeFSP.readFile(copy, "utf8")),
        "read-only sign-in",
      );
    }),
  );

  it.effect("a sign-out at the instance, or forgetting the seat, leaves no copy behind", () =>
    Effect.gen(function* () {
      const { plant, profile, seat, copy } = yield* fixture;
      const exists = (file: string) =>
        Effect.promise(() =>
          NodeFSP.access(file).then(
            () => true,
            () => false,
          ),
        );
      yield* plant("signed-in");
      yield* shareAntigravitySignIn(profile);
      assert.isTrue(yield* exists(copy));
      yield* Effect.promise(() => NodeFSP.rm(NodePath.join(profile, TOKEN)));
      yield* shareAntigravitySignIn(profile);
      assert.isFalse(yield* exists(copy));

      yield* plant("signed-in");
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(profile, "antigravity-acp", "acp_token.json"), "legacy"),
      );
      yield* shareAntigravitySignIn(profile);
      yield* forgetAntigravitySignIn(profile);
      assert.isFalse(yield* exists(copy));
      assert.isFalse(yield* exists(NodePath.join(seat, "antigravity-acp", "acp_token.json")));
      assert.deepStrictEqual(
        yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(seat, "antigravity-acp"))),
        [],
      );
    }),
  );
});
