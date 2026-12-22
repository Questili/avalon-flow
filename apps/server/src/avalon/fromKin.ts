import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { ServerConfig } from "../config.ts";

/**
 * What a server set up while Avalon was named Kin still meets under the old name: its environment
 * file, its settings, and the addresses GitHub, coding agents and sent links hold. The database has
 * its own step, `persistence/kinRename.ts`.
 */

/** `/kin/…` and `/api/kin/…` as the address that answers now. */
export const currentAddress = (url: string) =>
  url.replace(/^(\/api)?\/kin(?=[/?#]|$)/, "$1/avalon");

export const oldAddresses = <E, R>(
  answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.updateService(answer, HttpServerRequest.HttpServerRequest, (request) => {
    const url = currentAddress(request.url);
    return url === request.url ? request : request.modify({ url });
  });

const SETTING_KEY = /"kin(?=[A-Z][A-Za-z]*"\s*:)/g;
const COMMAND = /"kin\.(?=[A-Za-z.]+")/g;

/** Settings and key bindings saved under the old names, rewritten before anything reads them. */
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
