import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";

import { boundaryStates } from "./boundaries.ts";
import { normalize } from "./normalize.ts";
import { phoneCandidates } from "./phone/inventory.ts";
import { sourceReader } from "./source.ts";
import { webCandidates } from "./web/inventory.ts";
import { summary } from "./summary.ts";

// The parser and legacy candidate builder use the same synchronous read-through source cache.
// @effect-diagnostics nodeBuiltinImport:off - TypeScript source resolution is synchronous.
import * as NodeFS from "node:fs";

export const ROOT = new URL("../../../", import.meta.url);

export function buildCatalogue(
  root: string,
  path: Pick<Path.Path, "join" | "dirname" | "normalize">,
) {
  const cache = new Map<string, string | undefined>();
  const read = (file: string) => {
    if (!cache.has(file)) {
      try {
        cache.set(file, NodeFS.readFileSync(path.join(root, file), "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        cache.set(file, undefined);
      }
    }
    return cache.get(file);
  };
  const migrated = normalize(sourceReader(path, read), [
    ...webCandidates(root, (file) => read(file) ?? ""),
    ...phoneCandidates().map((entry) => ({ ...entry, origin: "reviewed" })),
  ]);
  const entries = [...migrated.entries, ...boundaryStates(read)].sort((a, b) =>
    a.id.localeCompare(b.id, "en"),
  );
  return { entries, aliases: migrated.aliases };
}

export function renderOutput(
  root: string,
  path: Pick<Path.Path, "join" | "dirname" | "normalize">,
) {
  const { entries, aliases } = buildCatalogue(root, path);
  const pretty = (items: readonly unknown[]) => JSON.stringify(items, null, 2) + "\n";
  return {
    entries,
    files: {
      "web-kin.json": pretty(
        entries.filter((e) => e.surface !== "phone" && e.product === "avalon-flow"),
      ),
      "web-t3.json": pretty(entries.filter((e) => e.product === "t3-coding")),
      "phone-kin.json": pretty(entries.filter((e) => e.surface === "phone")),
      "aliases.json":
        JSON.stringify(
          Object.fromEntries(Object.entries(aliases).sort(([a], [b]) => a.localeCompare(b, "en"))),
          null,
          2,
        ) + "\n",
    },
  };
}

const canonicalJson = (value: string) => JSON.stringify(JSON.parse(value));

const statsJson = (entries: ReturnType<typeof buildCatalogue>["entries"]) =>
  JSON.stringify(summary(entries), null, 2);

const command = Command.make(
  "kin-sim-catalogue",
  {
    check: Flag.Boolean("check").pipe(Flag.withDefault(false)),
    stats: Flag.Boolean("stats").pipe(Flag.withDefault(false)),
  },
  Effect.fn(function* ({ check, stats }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* path.fromFileUrl(ROOT);
    const output = renderOutput(root, path);
    for (const [name, contents] of Object.entries(output.files)) {
      const target = path.join(import.meta.dirname, name);
      if (check) {
        const current = yield* fs.readFileString(target);
        if (canonicalJson(current) !== canonicalJson(contents))
          throw new Error(`${name} is stale; run node scripts/kin-sim/catalogue/generate.ts`);
      } else if (!stats) {
        yield* fs.writeFileString(target, contents);
      }
    }
    yield* Console.log(
      stats ? statsJson(output.entries) : `${output.entries.length} catalogue entries`,
    );
  }),
);

if (import.meta.main) {
  Command.run(command, { version: "1.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
