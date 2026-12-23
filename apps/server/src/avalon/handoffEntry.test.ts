import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Header } from "tar";

import { unpack } from "../peer/handoff/HandoffScratch.ts";

const mtime = DateTime.toDateUtc(DateTime.makeUnsafe(0));
const block = (data: ConstructorParameters<typeof Header>[0] & object, body = "") => {
  const header = new Header({ mode: 0o644, size: body.length, mtime, ...data });
  header.encode();
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  padded.write(body);
  return Buffer.concat([header.block!, padded]);
};
const root = block({ path: "./", type: "Directory", mode: 0o755 });
const end = Buffer.alloc(1024);

it.layer(NodeServices.layer)("a handed-over folder's archive", (it) => {
  it.effect("unpacks a plain file, and refuses one that carries a link target", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-handoff-" });
      const file = block({ path: "./note.txt", type: "File" }, "hello");
      const linkTarget = block(
        { path: "././@LongLink", type: "NextFileHasLongLinkpath" },
        "a/".repeat(300),
      );
      const run = Effect.fnUntraced(function* (name: string, blocks: ReadonlyArray<Buffer>) {
        const cwd = path.join(temp, name);
        yield* fs.makeDirectory(cwd);
        yield* fs.writeFile(path.join(temp, `${name}.tar`), Buffer.concat([...blocks, end]));
        const exit = yield* unpack(path.join(temp, `${name}.tar`), cwd).pipe(Effect.exit);
        return [Exit.isSuccess(exit), yield* fs.readDirectory(cwd)];
      });
      assert.deepStrictEqual(yield* run("plain", [root, file]), [true, ["note.txt"]]);
      assert.deepStrictEqual(yield* run("link", [root, linkTarget, file]), [false, []]);
    }),
  );
});
