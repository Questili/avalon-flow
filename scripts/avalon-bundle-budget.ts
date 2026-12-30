#!/usr/bin/env node
// Reads a finished web build (apps/web/dist) and/or Expo phone export without building anything,
// measures gzipped bytes loaded before first screen, and fails when any entry exceeds its budget.

import * as NodeZlib from "node:zlib";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

const BudgetEntrySchema = Schema.Struct({
  description: Schema.String,
  measuredBytesGz: Schema.Number,
  budgetBytesGz: Schema.Number,
  enforcedInCi: Schema.Boolean,
});

const PhoneBudgetEntrySchema = Schema.Struct({
  description: Schema.String,
  measuredBytesRaw: Schema.Number,
  measuredBytesGz: Schema.Number,
  budgetBytesGz: Schema.Number,
  enforcedInCi: Schema.Boolean,
});

export const BundleBudgetConfigSchema = Schema.Struct({
  marginPercent: Schema.Number,
  gzipLevel: Schema.Number,
  measuredCommit: Schema.String,
  web: Schema.Record(Schema.String, BudgetEntrySchema),
  phone: Schema.Struct({
    enforcedInCi: Schema.Boolean,
    ciNote: Schema.String,
    measureCommand: Schema.String,
    platforms: Schema.Record(Schema.String, PhoneBudgetEntrySchema),
  }),
});
export type BundleBudgetConfig = typeof BundleBudgetConfigSchema.Type;

const ViteManifestEntrySchema = Schema.Struct({
  file: Schema.String,
  name: Schema.optionalKey(Schema.String),
  src: Schema.optionalKey(Schema.String),
  isEntry: Schema.optionalKey(Schema.Boolean),
  imports: Schema.optionalKey(Schema.Array(Schema.String)),
  dynamicImports: Schema.optionalKey(Schema.Array(Schema.String)),
  css: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ViteManifestEntry = typeof ViteManifestEntrySchema.Type;
export type ViteManifest = Readonly<Record<string, ViteManifestEntry>>;

const ViteManifestSchema = Schema.Record(Schema.String, ViteManifestEntrySchema);

const ExpoPlatformMetadataSchema = Schema.Struct({
  bundle: Schema.String,
});

const ExpoExportMetadataSchema = Schema.Struct({
  fileMetadata: Schema.Record(Schema.String, ExpoPlatformMetadataSchema),
});

export class BundleBudgetError extends Schema.TaggedError<BundleBudgetError>()(
  "BundleBudgetError",
  {
    message: Schema.String,
  },
) {}

export interface MeasuredEntry {
  readonly path: string;
  readonly files: number;
  readonly rawBytes: number;
  readonly gzBytes: number;
}

export interface BudgetRow {
  readonly path: string;
  readonly files: number;
  readonly measuredBytesGz: number;
  readonly budgetBytesGz: number;
  readonly diffBytesGz: number;
  readonly exceeded: boolean;
}

const decodeBudgetConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BundleBudgetConfigSchema),
);
const decodeViteManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(ViteManifestSchema));
const decodeExpoMetadata = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ExpoExportMetadataSchema),
);

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("..", import.meta.url))),
);

const CHAT_LAYOUT_ROUTE = "src/routes/_chat.tsx?tsr-split=component";
const AVALON_HOME_FALLBACK_ROUTES = [
  "src/routes/_chat.avalon.tsx?tsr-split=component",
  "src/routes/_chat.avalon.index.tsx?tsr-split=component",
] as const;
const AVALON_CHAT_ROUTE =
  "src/routes/_chat.avalon.$environmentId.$orgId.$chatId.tsx?tsr-split=component";

function findChunkByName(manifest: ViteManifest, name: string): string | undefined {
  for (const [key, entry] of Object.entries(manifest)) {
    if (entry.name === name) return key;
  }
  return undefined;
}

/**
 * Resolves the manifest entry keys whose static JS and CSS closure loads before each screen.
 * `index.html` bootstraps `app-shell` unconditionally before React mounts, so every path starts
 * from `["index.html", appShellKey]`.
 */
export function resolveWebEntryRoots(
  manifest: ViteManifest,
): Effect.Effect<Readonly<Record<string, ReadonlyArray<string>>>, BundleBudgetError> {
  if (!Object.hasOwn(manifest, "index.html")) {
    return Effect.fail(
      new BundleBudgetError({ message: "Vite manifest is missing the index.html entry." }),
    );
  }
  const appShellKey =
    findChunkByName(manifest, "app-shell") ??
    manifest["index.html"]?.dynamicImports?.[0] ??
    (Object.hasOwn(manifest, "src/main.tsx") ? "src/main.tsx" : undefined);
  if (appShellKey === undefined || !Object.hasOwn(manifest, appShellKey)) {
    return Effect.fail(
      new BundleBudgetError({
        message: "Vite manifest is missing the app-shell entry chunk.",
      }),
    );
  }
  if (!Object.hasOwn(manifest, CHAT_LAYOUT_ROUTE)) {
    return Effect.fail(
      new BundleBudgetError({
        message: `Vite manifest is missing ${CHAT_LAYOUT_ROUTE}.`,
      }),
    );
  }
  const avalonStartKey = findChunkByName(manifest, "avalon-start");
  const homeRouteKeys =
    avalonStartKey !== undefined
      ? [CHAT_LAYOUT_ROUTE, avalonStartKey]
      : [
          CHAT_LAYOUT_ROUTE,
          ...AVALON_HOME_FALLBACK_ROUTES.filter((key) => Object.hasOwn(manifest, key)),
        ];
  if (avalonStartKey === undefined && homeRouteKeys.length === 1) {
    return Effect.fail(
      new BundleBudgetError({
        message:
          "Vite manifest is missing both the avalon-start chunk and Avalon home route chunks.",
      }),
    );
  }
  if (!Object.hasOwn(manifest, AVALON_CHAT_ROUTE)) {
    return Effect.fail(
      new BundleBudgetError({
        message: `Vite manifest is missing ${AVALON_CHAT_ROUTE}.`,
      }),
    );
  }

  return Effect.succeed({
    "web/app-shell": ["index.html", appShellKey],
    "web/home": ["index.html", appShellKey, ...homeRouteKeys],
    "web/chat": ["index.html", appShellKey, ...homeRouteKeys, AVALON_CHAT_ROUTE],
  });
}

/** Collects every JS and CSS file reached through static `imports` from the given manifest keys. */
export function collectStaticClosure(
  manifest: ViteManifest,
  rootKeys: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, BundleBudgetError> {
  const visited = new Set<string>();
  const files = new Set<string>();
  const stack = [...rootKeys];

  while (stack.length > 0) {
    const key = stack.pop()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const entry = manifest[key];
    if (entry === undefined) {
      return Effect.fail(
        new BundleBudgetError({ message: `Vite manifest references missing chunk '${key}'.` }),
      );
    }
    files.add(entry.file);
    for (const cssFile of entry.css ?? []) {
      files.add(cssFile);
    }
    for (const importedKey of entry.imports ?? []) {
      if (!visited.has(importedKey)) stack.push(importedKey);
    }
  }

  return Effect.succeed([...files].toSorted());
}

export const measureWebBuild = Effect.fn("avalonBundleBudget.measureWebBuild")(function* (
  webDistDir: string,
  gzipLevel: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolvedDist = path.resolve(webDistDir);
  const manifestPath = path.join(resolvedDist, ".vite", "manifest.json");

  const manifestExists = yield* fs.exists(manifestPath);
  if (!manifestExists) {
    return yield* new BundleBudgetError({
      message: `No web build manifest at ${manifestPath}. Build @t3tools/web first.`,
    });
  }

  const manifestRaw = yield* fs.readFileString(manifestPath).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to read ${manifestPath}: ${String(cause)}`,
        }),
    ),
  );
  const manifest = yield* decodeViteManifest(manifestRaw).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to parse ${manifestPath}: ${String(cause)}`,
        }),
    ),
  );

  const roots = yield* resolveWebEntryRoots(manifest);
  const sizeCache = new Map<string, { readonly raw: number; readonly gz: number }>();

  const measureFile = Effect.fn("avalonBundleBudget.measureFile")(function* (relativeFile: string) {
    const cached = sizeCache.get(relativeFile);
    if (cached !== undefined) return cached;
    const absoluteFile = path.join(resolvedDist, relativeFile);
    const bytes = yield* fs.readFile(absoluteFile).pipe(
      Effect.mapError(
        (cause) =>
          new BundleBudgetError({
            message: `Failed to read built asset ${absoluteFile}: ${String(cause)}`,
          }),
      ),
    );
    const gz = NodeZlib.gzipSync(bytes, { level: gzipLevel }).length;
    const measured = { raw: bytes.length, gz };
    sizeCache.set(relativeFile, measured);
    return measured;
  });

  const measured: Array<MeasuredEntry> = [];
  for (const [entryPath, rootKeys] of Object.entries(roots)) {
    const files = yield* collectStaticClosure(manifest, rootKeys);
    let rawBytes = 0;
    let gzBytes = 0;
    for (const file of files) {
      const size = yield* measureFile(file);
      rawBytes += size.raw;
      gzBytes += size.gz;
    }
    measured.push({ path: entryPath, files: files.length, rawBytes, gzBytes });
  }
  return measured;
});

export const measurePhoneExport = Effect.fn("avalonBundleBudget.measurePhoneExport")(function* (
  phoneExportDir: string,
  gzipLevel: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolvedDir = path.resolve(phoneExportDir);
  const metadataPath = path.join(resolvedDir, "metadata.json");

  const exists = yield* fs.exists(metadataPath);
  if (!exists) {
    return yield* new BundleBudgetError({
      message: `No Expo export metadata at ${metadataPath}. Export apps/mobile first.`,
    });
  }

  const raw = yield* fs.readFileString(metadataPath).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to read ${metadataPath}: ${String(cause)}`,
        }),
    ),
  );
  const metadata = yield* decodeExpoMetadata(raw).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to parse ${metadataPath}: ${String(cause)}`,
        }),
    ),
  );

  const measured: Array<MeasuredEntry> = [];
  for (const [platform, info] of Object.entries(metadata.fileMetadata).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const bundlePath = path.join(resolvedDir, info.bundle);
    const bytes = yield* fs.readFile(bundlePath).pipe(
      Effect.mapError(
        (cause) =>
          new BundleBudgetError({
            message: `Failed to read phone bundle ${bundlePath}: ${String(cause)}`,
          }),
      ),
    );
    const gzBytes = NodeZlib.gzipSync(bytes, { level: gzipLevel }).length;
    measured.push({
      path: `phone/${platform}`,
      files: 1,
      rawBytes: bytes.length,
      gzBytes,
    });
  }

  if (measured.length === 0) {
    return yield* new BundleBudgetError({
      message: `Expo export metadata at ${metadataPath} listed no platform bundles.`,
    });
  }
  return measured;
});

export function evaluateBudgets(
  measured: ReadonlyArray<MeasuredEntry>,
  budgets: Readonly<Record<string, { readonly budgetBytesGz: number }>>,
): Effect.Effect<ReadonlyArray<BudgetRow>, BundleBudgetError> {
  const rows: Array<BudgetRow> = [];
  for (const item of measured) {
    const target = budgets[item.path];
    if (target === undefined) {
      return Effect.fail(
        new BundleBudgetError({
          message: `No budget configured for '${item.path}'.`,
        }),
      );
    }
    const diffBytesGz = item.gzBytes - target.budgetBytesGz;
    rows.push({
      path: item.path,
      files: item.files,
      measuredBytesGz: item.gzBytes,
      budgetBytesGz: target.budgetBytesGz,
      diffBytesGz,
      exceeded: item.gzBytes > target.budgetBytesGz,
    });
  }
  return Effect.succeed(rows);
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function formatSignedKiB(bytes: number): string {
  const sign = bytes > 0 ? "+" : bytes < 0 ? "-" : "";
  return `${sign}${(Math.abs(bytes) / 1024).toFixed(1)} KiB`;
}

export function formatBudgetTable(rows: ReadonlyArray<BudgetRow>): string {
  const header = ["path", "measured", "budget", "difference", "status"] as const;
  const formatted = rows.map((row) => [
    row.path,
    `${formatKiB(row.measuredBytesGz)} (${row.measuredBytesGz} B)`,
    `${formatKiB(row.budgetBytesGz)} (${row.budgetBytesGz} B)`,
    `${formatSignedKiB(row.diffBytesGz)} (${row.diffBytesGz >= 0 ? "+" : ""}${row.diffBytesGz} B)`,
    row.exceeded ? "FAIL" : "OK",
  ]);
  const widths = header.map((col, idx) =>
    Math.max(col.length, ...formatted.map((cells) => cells[idx]!.length)),
  );
  const padRow = (cells: ReadonlyArray<string>) =>
    cells
      .map((cell, idx) =>
        idx === 0 || idx === 4 ? cell.padEnd(widths[idx]!) : cell.padStart(widths[idx]!),
      )
      .join("  ");
  const rule = widths.map((width) => "-".repeat(width)).join("  ");
  return [padRow(header), rule, ...formatted.map(padRow)].join("\n");
}

export const readBudgetConfig = Effect.fn("avalonBundleBudget.readBudgetConfig")(function* (
  budgetFilePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs.readFileString(budgetFilePath).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to read budget file ${budgetFilePath}: ${String(cause)}`,
        }),
    ),
  );
  return yield* decodeBudgetConfig(raw).pipe(
    Effect.mapError(
      (cause) =>
        new BundleBudgetError({
          message: `Failed to parse budget file ${budgetFilePath}: ${String(cause)}`,
        }),
    ),
  );
});

export const checkBundleBudgets = Effect.fn("avalonBundleBudget.check")(function* (input: {
  readonly budgetPath: string;
  readonly webDist: Option.Option<string>;
  readonly phoneExport: Option.Option<string>;
  readonly skipWeb: boolean;
}) {
  const path = yield* Path.Path;
  const root = yield* RepoRoot;
  const config = yield* readBudgetConfig(path.resolve(input.budgetPath));

  const rows: Array<BudgetRow> = [];
  if (!input.skipWeb) {
    const webDistDir = Option.getOrElse(input.webDist, () => path.join(root, "apps/web/dist"));
    const webMeasured = yield* measureWebBuild(webDistDir, config.gzipLevel);
    rows.push(...(yield* evaluateBudgets(webMeasured, config.web)));
  }

  if (Option.isSome(input.phoneExport)) {
    const phoneMeasured = yield* measurePhoneExport(input.phoneExport.value, config.gzipLevel);
    const phoneBudgets = Object.fromEntries(
      Object.entries(config.phone.platforms).map(([platform, entry]) => [
        `phone/${platform}`,
        entry,
      ]),
    );
    rows.push(...(yield* evaluateBudgets(phoneMeasured, phoneBudgets)));
  }

  if (rows.length === 0) {
    return yield* new BundleBudgetError({
      message: "Nothing to check: pass a web build (default) or --phone-export <dir>.",
    });
  }

  const failed = rows.filter((row) => row.exceeded);
  return { config, rows, failed };
});

export const avalonBundleBudgetCommand = Command.make(
  "avalon-bundle-budget",
  {
    webDist: Flag.String("web-dist").pipe(
      Flag.withDescription("Path to the finished web build directory (defaults to apps/web/dist)."),
      Flag.optional,
    ),
    phoneExport: Flag.String("phone-export").pipe(
      Flag.withDescription(
        "Optional path to a finished `expo export` output directory containing metadata.json.",
      ),
      Flag.optional,
    ),
    skipWeb: Flag.Boolean("skip-web").pipe(
      Flag.withDescription("Skip checking the web build (use with --phone-export)."),
      Flag.withDefault(false),
    ),
    budget: Flag.String("budget").pipe(
      Flag.withDescription("Path to the bundle budget JSON file."),
      Flag.optional,
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* RepoRoot;
      const budgetPath = Option.getOrElse(input.budget, () =>
        path.join(root, "scripts/avalon-bundle-budget.json"),
      );
      const { rows, failed } = yield* checkBundleBudgets({
        budgetPath,
        webDist: input.webDist,
        phoneExport: input.phoneExport,
        skipWeb: input.skipWeb,
      });
      const table = formatBudgetTable(rows);
      if (failed.length > 0) {
        yield* Console.error("Bundle size budget exceeded:\n");
        yield* Console.error(table);
        yield* Effect.sync(() => {
          process.exitCode = 1;
        });
        return;
      }
      yield* Console.log(table);
    }).pipe(
      Effect.catch((error) =>
        Console.error(error.message).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
      ),
    ),
).pipe(
  Command.withDescription(
    "Check gzipped first-screen web and phone bundle sizes against scripts/avalon-bundle-budget.json.",
  ),
);

if (import.meta.main) {
  Command.run(avalonBundleBudgetCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
