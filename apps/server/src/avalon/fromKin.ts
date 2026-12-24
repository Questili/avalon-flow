import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { fromJsonStringPretty, fromLenientJson } from "@t3tools/shared/schemaJson";

import { ServerConfig } from "../config.ts";

/** Every setting named after Kin, without that name. Only these: people name their accounts freely. */
const SETTINGS = new Set([
  "BackgroundModelSelection",
  "ClearUpdatesAfterReply",
  "FirstReader",
  "FirstReaderInstructsAt",
  "ForkShortCache",
  "InstructionPlacement",
  "NonClaudeAgents",
  "SessionCarry",
  "SessionCompactAtTokens",
  "SessionFork",
  "SessionOutsideEndsCarry",
  "SessionUpkeep",
  "TriggerSendOnly",
]);
const Settings = Schema.Record(Schema.String, Schema.Unknown);
const decode = Schema.decodeExit(fromLenientJson(Settings));
const encode = Schema.encodeSync(fromJsonStringPretty(Settings));

const renamedSettings = (saved: string) => {
  const settings = decode(saved);
  if (Exit.isFailure(settings)) return saved;
  const isOld = (key: string) => key.startsWith("kin") && SETTINGS.has(key.slice(3));
  if (!Object.keys(settings.value).some(isOld)) return saved;
  return encode(
    Object.fromEntries(
      Object.entries(settings.value).map(([key, value]) => [
        isOld(key) ? `avalon${key.slice(3)}` : key,
        value,
      ]),
    ),
  );
};
const renamedKeybindings = (saved: string) =>
  saved.replaceAll('"kin.switchList"', '"avalon.switchList"');

/**
 * Settings and key bindings saved while Avalon was named Kin, renamed before anything reads them. The
 * first start does it, and the first after going back to before the rename; others find nothing. A failure stops the start, or the server would run on
 * defaults and save them. The database has its own step, `persistence/kinRename.ts`.
 */
export const renameKinSettings = Layer.effectDiscard(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { settingsPath, keybindingsConfigPath, stateDir } = yield* ServerConfig;
    const rename = Effect.fn("Avalon.renameKinSettings")(function* (
      file: string,
      renamed: (saved: string) => string,
    ) {
      if (!(yield* fs.exists(file))) return;
      const saved = yield* fs.readFileString(file);
      const now = renamed(saved);
      if (now === saved) return;
      const next = `${file}.renamed`;
      yield* fs.writeFileString(next, now, { mode: (yield* fs.stat(file)).mode & 0o777 });
      yield* fs.rename(next, file);
    });
    yield* rename(settingsPath, renamedSettings);
    yield* rename(keybindingsConfigPath, renamedKeybindings);
    const daily = path.join(stateDir, "kin-cache-daily");
    if (yield* fs.exists(daily)) {
      const now = path.join(stateDir, "avalon-cache-daily");
      // Both are there after going back to the version from before the rename: its own is the newer.
      yield* fs.remove(now, { recursive: true, force: true });
      yield* fs.rename(daily, now);
    }
  }).pipe(Effect.orDie),
);
