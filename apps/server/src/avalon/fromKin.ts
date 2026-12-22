import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig } from "../config.ts";

const SETTING_KEY = /"kin(?=[A-Z][A-Za-z]*"\s*:)/g;
const COMMAND = /"kin\.(?=[A-Za-z.]+")/g;

/**
 * Settings and key bindings saved while Avalon was named Kin, rewritten before anything reads them.
 * The first start converts them; later ones find nothing. The database has its own step,
 * `persistence/kinRename.ts`.
 */
export const renameKinSettings = Layer.effectDiscard(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { settingsPath, keybindingsConfigPath, stateDir } = yield* ServerConfig;
    const rename = Effect.fn("Avalon.renameKinSettings")(function* (
      file: string,
      old: RegExp,
      now: string,
    ) {
      if (!(yield* fs.exists(file))) return;
      const saved = yield* fs.readFileString(file);
      const renamed = saved.replace(old, now);
      if (renamed === saved) return;
      const next = `${file}.renamed`;
      yield* fs.writeFileString(next, renamed, { mode: (yield* fs.stat(file)).mode & 0o777 });
      yield* fs.rename(next, file);
    });
    yield* rename(settingsPath, SETTING_KEY, '"avalon');
    yield* rename(keybindingsConfigPath, COMMAND, '"avalon.');
    const daily = path.join(stateDir, "kin-cache-daily");
    if (yield* fs.exists(daily)) yield* fs.rename(daily, path.join(stateDir, "avalon-cache-daily"));
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Avalon couldn't rename its saved settings", { cause }),
    ),
  ),
);
