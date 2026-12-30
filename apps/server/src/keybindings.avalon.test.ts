import { KeybindingsConfig } from "@t3tools/contracts/keybindings";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "./config.ts";
import * as Keybindings from "./keybindings.ts";

const KeybindingsConfigJson = Schema.fromJsonString(KeybindingsConfig);
const decodeKeybindingsConfigJson = Schema.decodeUnknownEffect(KeybindingsConfigJson);
const layerKeybindings = () =>
  Keybindings.layer.pipe(
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "t3code-keybindings-avalon-test-",
        }),
      ),
    ),
  );

it.layer(NodeServices.layer)("avalon keybindings upgrades", (it) => {
  it.effect("strips retired avalon.developer entry on startup without raising config issues", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(path.dirname(keybindingsConfigPath), { recursive: true });
      yield* fs.writeFileString(
        keybindingsConfigPath,
        JSON.stringify([
          { key: "mod+shift+d", command: "avalon.developer" },
          { key: "mod+shift+k", command: "avalon.switchList" },
        ]),
      );

      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const state = yield* keybindings.loadConfigState;
      assert.deepEqual(state.issues, []);

      const persisted = yield* decodeKeybindingsConfigJson(
        yield* fs.readFileString(keybindingsConfigPath),
      );
      assert.isFalse(persisted.some((entry) => (entry.command as string) === "avalon.developer"));
      assert.isTrue(persisted.some((entry) => entry.command === "avalon.switchList"));
    }).pipe(Effect.provide(layerKeybindings())),
  );
});
